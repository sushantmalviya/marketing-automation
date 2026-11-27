import logging
from django.conf import settings
from django.db import IntegrityError
from apps.common.models import atomic_transaction
from .exceptions import (
    AIProviderError,
    DuplicateTextRequestError,
)
from .orchestrator import ALLOWED_SOCIAL_PLATFORMS, AIOrchestrator
from .image_generation_service import (
    ImageGenerationService,
    get_brand_voice_for_user,
    serialize_brand_identity,
)
from .image_specs import ImageAspectRatio, ImageModelKey, ImageQuality
from apps.billing.services import BillingService, InsufficientCreditsError
from ..models import ContentDraft, ImageReference, TextGenerationJob
from ..services.content_draft_service import ContentDraftService

logger = logging.getLogger(__name__)


class AILifecycleService:
    """
    Coordinates the higher-level lifecycle of an AI operation.
    Manages billing deductions, idempotency, and version tracking around AIOrchestrator and ImageGenerationService.
    """

    def __init__(self):
        self.orchestrator = AIOrchestrator()
        self.image_service = ImageGenerationService()

    def _get_brand_identity(self, user=None) -> dict:
        try:
            bv = get_brand_voice_for_user(user) if user is not None else None
            if bv is None and user is None:
                from ..models import BrandVoice
                bv = BrandVoice.objects.first()
            return serialize_brand_identity(bv)
        except Exception:
            return {}

    @staticmethod
    def _acquire_text_job(user, endpoint: str, idempotency_key: str | None, draft=None):
        """
        Acquire or replay an idempotent TextGenerationJob row for (user, endpoint, idempotency_key).
        Returns (job, cached_payload_or_none). Raises DuplicateTextRequestError if PENDING.
        """
        clean_key = (idempotency_key or "").strip()
        if not clean_key or user is None:
            return None, None

        organization = getattr(user, "organization", None)
        for _ in range(2):
            existing = TextGenerationJob.objects.filter(
                user=user,
                endpoint=endpoint,
                idempotency_key=clean_key,
            ).first()
            if existing:
                if existing.status == TextGenerationJob.Status.COMPLETED:
                    return existing, existing.response_payload
                if existing.status == TextGenerationJob.Status.PENDING:
                    raise DuplicateTextRequestError(
                        "An identical AI request is already running. Please wait."
                    )
                existing.delete()

            try:
                job = TextGenerationJob.objects.create(
                    user=user,
                    organization=organization,
                    draft=draft,
                    endpoint=endpoint,
                    idempotency_key=clean_key,
                    status=TextGenerationJob.Status.PENDING,
                )
                return job, None
            except IntegrityError:
                continue

        raise DuplicateTextRequestError("Duplicate AI text request detected.")

    @staticmethod
    def _complete_text_job(job: TextGenerationJob | None, payload: dict):
        if job is None:
            return
        job.status = TextGenerationJob.Status.COMPLETED
        job.response_payload = payload
        job.error_message = ""
        job.save(update_fields=["status", "response_payload", "error_message", "updated_at"])

    @staticmethod
    def _fail_text_job(job: TextGenerationJob | None, exc: Exception):
        if job is None:
            return
        job.status = TextGenerationJob.Status.FAILED
        job.error_message = str(exc)
        job.save(update_fields=["status", "error_message", "updated_at"])

    def process_content_spec_and_questions(
        self,
        user_prompt: str,
        user=None,
        idempotency_key: str | None = None,
    ) -> dict:
        """
        Deducts credits, extracts the spec, and generates 10 contextual questions in one workflow step.
        Idempotent when idempotency_key is provided.
        """
        job, cached = self._acquire_text_job(user, "analyze_prompt", idempotency_key)
        if cached is not None:
            return cached

        clean_key = (idempotency_key or "").strip()
        billing_idem = f"txt:{user.id}:analyze:{clean_key}" if (user is not None and clean_key) else None

        try:
            with atomic_transaction():
                organization = getattr(user, "organization", None) if user is not None else None
                BillingService.consume_credits(
                    amount=5,
                    description="Extracted content spec and generated questions",
                    organization=organization,
                    idempotency_key=billing_idem,
                )

                brand_identity = self._get_brand_identity(user=user)
                result = self.orchestrator.extract_spec_and_questions(user_prompt, brand_identity)

                payload = {
                    "content_spec": result["content_spec"],
                    "questions": result["questions"],
                }
            self._complete_text_job(job, payload)
            return payload
        except Exception as exc:
            self._fail_text_job(job, exc)
            raise

    def enhance_content_prompt(
        self,
        draft: ContentDraft,
        content_spec: dict,
        user_answers: dict,
        user,
        original_prompt: str = "",
    ):
        """
        Merges the original concept, content spec, and user answers into an enhanced prompt string.
        Uses fast local string merging — no extra AI call needed here.
        """
        with atomic_transaction():
            organization = getattr(user, "organization", None) if user is not None else None
            BillingService.consume_credits(
                amount=3,
                description=f"Enhanced prompt for ContentDraft {draft.id}",
                reference_id=str(draft.id),
                organization=organization,
            )

            base_prompt = (original_prompt or draft.original_prompt or "").strip()
            enhanced_prompt = self._merge_spec_and_answers(
                content_spec, user_answers, original_prompt=base_prompt
            )

            setattr(draft, "enhanced_prompt", enhanced_prompt)
            draft.save(update_fields=["enhanced_prompt"])

            version = ContentDraftService.create_content_version(draft, user, reason="Prompt Enhancement")

            return enhanced_prompt, version

    @staticmethod
    def _merge_spec_and_answers(content_spec: dict, user_answers: dict, original_prompt: str = "") -> str:
        """
        Deterministically merge the original prompt, spec fields, and user answers into a concise
        Key = Value prompt string. No AI call — instant execution.
        """
        lines = []
        clean_original = str(original_prompt or "").strip()
        if clean_original:
            lines.append(f"Original Concept = {clean_original}")

        for key, value in content_spec.items():
            if value is None or value == "" or value == []:
                continue
            clean_key = str(key).replace("_", " ").title()
            clean_val = ", ".join(value) if isinstance(value, list) else str(value)
            lines.append(f"{clean_key} = {clean_val}")

        for question, answer in user_answers.items():
            if not answer or answer == [] or answer == "":
                continue
            words = str(question).strip().rstrip("?").split()
            short_key = " ".join(words[:5]).title() if len(words) > 3 else str(question).rstrip("?").title()
            clean_val = ", ".join(answer) if isinstance(answer, list) else str(answer)
            lines.append(f"{short_key} = {clean_val}")

        return "\n".join(lines)

    def generate_image_for_platform(self, platform_record, user, reason="Image Generation", model=None, quality=None, aspect_ratio=None):
        """
        Generates an image for a specific platform and saves a reference.
        """
        with atomic_transaction():
            draft = platform_record.draft

            if model or quality or aspect_ratio:
                result = self.image_service.generate_for_user(
                    user=user,
                    prompt=draft.enhanced_prompt or draft.original_prompt,
                    model_key=model or ImageModelKey.GOOGLE_NANO_BANANA,
                    quality=quality or ImageQuality.HIGH,
                    aspect_ratio=aspect_ratio or ImageAspectRatio.RATIO_1_1,
                    draft=draft,
                    platform_records=[platform_record],
                    platform_label=platform_record.platform,
                    reason=reason,
                )
                image_ref = platform_record.images.order_by("-created_at").first()
                return result["image_url"], image_ref

            organization = getattr(user, "organization", None) if user is not None else None
            BillingService.consume_credits(
                amount=10,
                description=f"Generated Image for {platform_record.platform}",
                reference_id=str(draft.id),
                organization=organization,
            )

            brand_identity = self._get_brand_identity(user=user)
            size = platform_record.image_size or "1024x1024"

            image_url = self.orchestrator.build_and_generate_image(
                enhanced_prompt=draft.enhanced_prompt,
                brand_identity=brand_identity,
                platform=platform_record.platform,
                size=size,
                reason=reason if reason != "Image Generation" else "",
            )

            version = ContentDraftService.create_content_version(draft, user, reason=reason)
            setattr(version, "image_url", image_url)
            version.save(update_fields=["image_url", "updated_at"])

            from apps.asset_library.models import Asset

            asset = Asset.objects.create(
                uploaded_by=user,
                name=f"Generated Image for {platform_record.platform}",
                file_url=image_url,
                asset_type=Asset.AssetType.IMAGE,
                path="/ai-generated/",
                tags=["ai-generated", platform_record.platform.lower()],
            )

            image_ref = ImageReference.objects.create(
                platform=platform_record,
                asset=asset,
            )

            return image_url, image_ref

    def generate_shared_image_for_draft(
        self,
        draft,
        user,
        reason="Image Generation",
        model=None,
        quality=None,
        aspect_ratio=None,
        idempotency_key=None,
    ):
        """
        Generates a single shared image for the draft using ImageGenerationService
        and links the resulting Asset to all associated platforms.
        """
        platforms = list(draft.platforms.all())
        if not platforms:
            return None

        resolved_model = model or getattr(draft, "image_model", None) or ImageModelKey.GOOGLE_NANO_BANANA
        resolved_quality = quality or getattr(draft, "image_quality", None) or ImageQuality.STANDARD
        resolved_ratio = aspect_ratio or getattr(draft, "image_aspect_ratio", None) or ImageAspectRatio.RATIO_1_1

        if (
            getattr(draft, "image_model", None) != resolved_model
            or getattr(draft, "image_quality", None) != resolved_quality
            or getattr(draft, "image_aspect_ratio", None) != resolved_ratio
        ):
            setattr(draft, "image_model", resolved_model)
            setattr(draft, "image_quality", resolved_quality)
            setattr(draft, "image_aspect_ratio", resolved_ratio)
            draft.save(update_fields=["image_model", "image_quality", "image_aspect_ratio", "updated_at"])

        prompt_text = (draft.enhanced_prompt or draft.original_prompt or "").strip()
        if reason and reason not in ("Image Generation", "Initial content generation"):
            prompt_text = f"{prompt_text}\n\nRefinement note: {reason}".strip()

        result = self.image_service.generate_for_user(
            user=user,
            prompt=prompt_text,
            model_key=resolved_model,
            quality=resolved_quality,
            aspect_ratio=resolved_ratio,
            idempotency_key=idempotency_key,
            draft=draft,
            platform_records=platforms,
            platform_label="Multi-Platform",
            reason=reason,
        )

        image_refs = list(ImageReference.objects.filter(platform__in=platforms, asset=result["asset"]))
        return result["image_url"], image_refs

    def generate_caption_for_platform(
        self,
        platform_record,
        user,
        reason="Caption Generation",
        create_version=True,
        billing_idempotency_key: str | None = None,
    ):
        """
        Generates a caption strictly for one of the 4 supported social media platforms.
        """
        if str(platform_record.platform or "").upper() not in ALLOWED_SOCIAL_PLATFORMS:
            raise AIProviderError(
                f"Unsupported caption platform '{platform_record.platform}'. "
                "Only FACEBOOK, INSTAGRAM, LINKEDIN, and X are supported."
            )

        with atomic_transaction():
            draft = platform_record.draft
            organization = getattr(user, "organization", None) if user is not None else None
            caption_cost = max(0, int(getattr(settings, "AI_CAPTION_CREDITS_PER_PLATFORM", 5)))

            BillingService.consume_credits(
                amount=caption_cost,
                description=f"Generated Caption for {platform_record.platform}",
                reference_id=str(draft.id),
                organization=organization,
                idempotency_key=billing_idempotency_key,
            )

            brand_identity = self._get_brand_identity(user=user)

            caption_text = self.orchestrator.build_and_generate_caption(
                enhanced_prompt=draft.enhanced_prompt or draft.original_prompt,
                platform=platform_record.platform,
                brand_identity=brand_identity,
                reason=reason if reason != "Caption Generation" else "",
            )

            platform_record.caption_text = caption_text
            platform_record.is_manually_edited = False
            platform_record.save(update_fields=["caption_text", "is_manually_edited", "updated_at"])

            if create_version:
                ContentDraftService.create_content_version(
                    draft, user, reason=reason, text_content=caption_text
                )

            return platform_record

    def improve_captions_for_draft(
        self,
        draft: ContentDraft,
        target_platforms: list,
        instructions: str,
        user,
        current_caption: str = "",
        idempotency_key: str | None = None,
    ) -> dict:
        """
        Improves existing caption(s) based on explicit user change instructions for
        the active platform or all 4 social platforms, with strict backend idempotency.
        """
        for plat in target_platforms:
            if str(plat.platform or "").upper() not in ALLOWED_SOCIAL_PLATFORMS:
                raise AIProviderError(f"Unsupported caption platform '{plat.platform}'.")

        job, cached = self._acquire_text_job(user, "improve_caption", idempotency_key, draft=draft)
        if cached is not None:
            return {**cached, "deduplicated": True}

        organization = getattr(user, "organization", None) if user is not None else None
        caption_cost = max(0, int(getattr(settings, "AI_CAPTION_CREDITS_PER_PLATFORM", 5)))
        total_required = caption_cost * len(target_platforms)
        balance = BillingService.get_balance(organization=organization)
        if balance < total_required:
            exc = InsufficientCreditsError(
                f"Not enough credits. Available balance: {balance}, required: {total_required}."
            )
            self._fail_text_job(job, exc)
            raise exc

        clean_key = (idempotency_key or "").strip()
        brand_identity = self._get_brand_identity(user=user)
        reference_prompt = (draft.enhanced_prompt or draft.original_prompt or "").strip()
        updated_texts = []

        try:
            for plat in target_platforms:
                existing_text = (plat.caption_text or "").strip() or current_caption.strip() or reference_prompt
                if not existing_text:
                    raise ValueError(f"No existing caption found for {plat.platform} to improve.")

                billing_idem = (
                    f"txt:{user.id}:improve:{clean_key}:{plat.id}"
                    if (user is not None and clean_key)
                    else None
                )

                with atomic_transaction():
                    BillingService.consume_credits(
                        amount=caption_cost,
                        description=f"Improved Caption for {plat.platform}",
                        reference_id=str(draft.id),
                        organization=organization,
                        idempotency_key=billing_idem,
                    )

                    revised_caption = self.orchestrator.build_and_improve_caption(
                        existing_caption=existing_text,
                        change_instructions=instructions.strip(),
                        platform=plat.platform,
                        brand_identity=brand_identity,
                        reference_prompt=reference_prompt,
                    )

                    plat.caption_text = revised_caption
                    plat.is_manually_edited = False
                    plat.save(update_fields=["caption_text", "is_manually_edited", "updated_at"])
                    updated_texts.append(revised_caption)

            version = ContentDraftService.create_content_version(
                draft,
                user,
                reason=f"Improve caption: {instructions.strip()[:120]}",
                text_content=updated_texts[0] if updated_texts else None,
            )

            payload = {
                "message": "Caption improved successfully.",
                "version_id": str(version.id),
                "version_number": version.version_number,
                "remaining_balance": BillingService.get_balance(organization=organization),
                "updated_platform_ids": [str(p.id) for p in target_platforms],
            }
            self._complete_text_job(job, payload)
            return {**payload, "deduplicated": False}
        except Exception as exc:
            self._fail_text_job(job, exc)
            raise
