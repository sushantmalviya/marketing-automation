from apps.content_studio.services.content_draft_service import ContentDraftService

ALLOWED_SOCIAL_PLATFORMS = {"FACEBOOK", "INSTAGRAM", "LINKEDIN", "X"}


class GenerateAIContentAction:
    """
    Action node that generates AI social media captions for the 4 supported platforms.
    """

    def execute(
        self,
        execution,
        node,
        config,
    ):
        prompt = config.get("prompt")
        content_type = str(config.get("content_type", "SOCIAL") or "SOCIAL").upper()
        platform_name = str(config.get("platform", "NONE") or "NONE").upper()

        if content_type != "SOCIAL":
            raise ValueError(
                f"Unsupported AI content_type '{content_type}'. Only 'SOCIAL' caption generation is allowed."
            )
        if platform_name not in ALLOWED_SOCIAL_PLATFORMS:
            raise ValueError(
                f"Unsupported AI platform '{platform_name}'. Allowed platforms: FACEBOOK, INSTAGRAM, LINKEDIN, X."
            )

        owner = execution.automation.owner

        # Create Draft
        draft = ContentDraftService.create_content_draft(
            user=owner,
            original_prompt=prompt,
            platforms=[platform_name],
            content_type="SOCIAL",
        )

        # Capture initial version
        version = ContentDraftService.create_content_version(
            draft, owner, reason="Initial Generation from Automation"
        )

        from apps.content_studio.ai.services import AILifecycleService

        lifecycle = AILifecycleService()

        for platform in draft.platforms.all():
            updated = lifecycle.generate_caption_for_platform(
                platform, owner, "Initial generation", create_version=False
            )
            if updated.caption_text and not version.text_content:
                version.text_content = updated.caption_text
                version.save(update_fields=["text_content", "updated_at"])

        return {
            "success": True,
            "generated_content_id": str(draft.id),
            "content_version_id": str(version.id),
        }
