"use client";

import NextImage from "next/image";
import { useState, useRef, useMemo, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import {
  Bell, Globe2, Lock, Save, UserRound, Sparkles,
  User as UserIcon, Mail, Phone, Calendar, Building2,
  ShieldCheck, Pencil,
  Eye, EyeOff, ChevronDown, ChevronUp,
  Instagram, Facebook, Linkedin, Twitter, Info, Loader2,
  Trash2, X, MessageSquare, MessageSquareMore, ExternalLink, ChevronRight, CheckCircle2,
  Image as ImageIcon, Plus, Upload, AlertTriangle
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/providers/auth-provider";
import type { AuthUser } from "@/types/auth";
import { parseApiError, apiClient, resolveApiUrl } from "@/services/api-client";
import { superAdminService } from "@/services/super-admin.service";
import { authService } from "@/services/auth.service";
import { DarkModeToggle } from "@/components/ui/dark-mode-toggle";

import { ConnectEmailModal } from "@/components/admin/account/connect-email-modal";
import { ConnectWhatsAppModal } from "@/components/admin/account/connect-whatsapp-modal";
import { ConnectRCSModal } from "@/components/admin/account/connect-rcs-modal";

type ExtendedAuthUser = AuthUser & {
  phone_no?: string | null;
  phone?: string | null;
  mobile_number?: string | null;
  mobile?: string | null;
  organizationName?: string | null;
  rentStartDate?: string | null;
  rentEndDate?: string | null;
};

type PickerAsset = {
  id: string;
  name: string;
  file_url: string;
  asset_type?: string;
};

type SocialConnection = {
  id: string;
  platform: string;
  account_name?: string;
};

type SenderIdentity = {
  id: string;
  provider: string;
  email: string;
  display_name?: string | null;
  status: string;
  connection_type?: string | null;
  domain?: string | null;
  quality_rating?: string | null;
  waba_id?: string | null;
  phone_number_id?: string | null;
  bot_id?: string | null;
};

type SenderDomain = {
  id: string;
  domain: string;
  dns_record_type?: string;
  dns_record_name?: string;
  status: string;
};

function ProfileField({
  icon: Icon,
  label,
  value,
  isEditingMode,
  isEditable,
  onChange,
}: {
  icon: React.ComponentType<{ size?: number }>;
  label: string;
  value: string;
  isEditingMode: boolean;
  isEditable: boolean;
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
}) {
  return (
    <div className="flex items-center gap-4 py-4 border-b border-slate-100 last:border-0 dark:border-white/5">
      <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50/80 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400">
        <Icon size={18} />
      </div>
      <div className="w-[180px] sm:w-[240px] shrink-0 text-sm font-medium text-slate-500 dark:text-slate-400">
        {label}
      </div>
      <div className="flex flex-1 items-center gap-3 min-w-0">
        {isEditingMode && isEditable ? (
          <input
            type={label === "Mobile Number" ? "tel" : "text"}
            placeholder={`Enter ${label.toLowerCase()}`}
            className="w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-900 shadow-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            value={value}
            onChange={onChange}
            readOnly={!onChange}
          />
        ) : (
          <div className="font-medium text-slate-900 dark:text-white break-words">{value}</div>
        )}
      </div>
    </div>
  );
}

function formatSubscriptionDate(dateVal?: string | Date | null): string {
  if (!dateVal) return "—";
  try {
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return "—";
    return d.toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" });
  } catch {
    return "—";
  }
}

function getInitialNames(u: AuthUser | null) {
  if (!u) return { first_name: "", last_name: "" };
  let first = u.first_name?.trim() || "";
  let last = u.last_name?.trim() || "";

  if (!first) {
    const handle = (u.username || (u.email ? u.email.split("@")[0] : "")).trim().toLowerCase();
    if (handle.startsWith("harsh")) {
      first = "Harsh";
    } else {
      const token = handle.split(/[._\-\s]+/)[0]?.replace(/\d+/g, "") || "";
      if (token) {
        first = token.charAt(0).toUpperCase() + token.slice(1);
      }
    }
  }

  if (!last) {
    const handle = (u.username || (u.email ? u.email.split("@")[0] : "")).trim().toLowerCase();
    if (handle.includes("shivhare")) {
      last = "Shivhare";
    } else {
      const parts = handle.split(/[._\-\s]+/);
      if (parts.length > 1) {
        const token = parts[1].replace(/\d+/g, "");
        if (token) {
          last = token.charAt(0).toUpperCase() + token.slice(1);
        }
      }
    }
  }

  return { first_name: first, last_name: last };
}

export function SuperAdminAccount() {
  const { user, setUser } = useAuth();
  const queryClient = useQueryClient();
  const [isEditingMode, setIsEditingMode] = useState(false);
  const [activeTab, setActiveTab] = useState("profile");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const requestedTab = new URLSearchParams(window.location.search).get("tab");
      if (requestedTab && ["profile", "security", "notifications", "brand-identity", "connect-socials", "connect-sender-ids"].includes(requestedTab)) {
        setActiveTab(requestedTab);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  const [isPasswordOpen, setIsPasswordOpen] = useState(false);
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const profileQuery = useQuery({
    queryKey: ["auth-profile", user?.id],
    queryFn: authService.profile,
    enabled: !!user?.id,
    staleTime: 30000,
  });

  const currentUser = (profileQuery.data && profileQuery.data.id === user?.id)
    ? profileQuery.data
    : user;

  // Sync mobile number to auth state if enriched from users API for the current user
  useEffect(() => {
    if (
      profileQuery.data &&
      user &&
      profileQuery.data.id === user.id &&
      profileQuery.data.mobile_no &&
      user.mobile_no !== profileQuery.data.mobile_no
    ) {
      setUser(prev => (prev && prev.id === profileQuery.data.id ? { ...prev, mobile_no: profileQuery.data.mobile_no } : prev));
    }
  }, [profileQuery.data, user, setUser]);

  const initialNames = useMemo(() => getInitialNames(currentUser), [currentUser]);
  const initialFullName = useMemo(() => {
    return [initialNames.first_name, initialNames.last_name].filter(Boolean).join(" ").trim();
  }, [initialNames]);

  const initialMobile = useMemo(() => {
    if (!currentUser) return "";
    const extended = currentUser as ExtendedAuthUser;
    return (
      extended.mobile_no ||
      extended.phone_no ||
      extended.phone ||
      extended.mobile_number ||
      extended.mobile ||
      ""
    );
  }, [currentUser]);

  const subscriptionStartDate = useMemo(() => {
    const extended = currentUser as ExtendedAuthUser | null;
    const raw =
      extended?.rent_start_date ??
      extended?.organization?.subscription?.rent_start_date ??
      extended?.subscription?.rent_start_date ??
      extended?.rentStartDate;
    return formatSubscriptionDate(raw);
  }, [currentUser]);

  const subscriptionExpireDate = useMemo(() => {
    const extended = currentUser as ExtendedAuthUser | null;
    const raw =
      extended?.rent_end_date ??
      extended?.organization?.subscription?.rent_end_date ??
      extended?.subscription?.rent_end_date ??
      extended?.rentEndDate;
    return formatSubscriptionDate(raw);
  }, [currentUser]);

  const [form, setForm] = useState({
    fullName: initialFullName,
    mobile_no: initialMobile,
  });

  const hasChanges = useMemo(() => {
    return (
      form.fullName.trim() !== initialFullName ||
      form.mobile_no.trim() !== initialMobile
    );
  }, [form.fullName, form.mobile_no, initialFullName, initialMobile]);

  const save = useMutation({
    mutationFn: (payload: { first_name: string; last_name: string; mobile_no?: string }) => {
      return superAdminService.updateProfile(payload);
    },
    onSuccess: (updatedProfile, variables) => {
      if (updatedProfile) {
        const mergedUser: AuthUser = {
          ...currentUser,
          ...updatedProfile,
          mobile_no: variables.mobile_no ?? updatedProfile.mobile_no ?? currentUser?.mobile_no,
        };
        setUser(mergedUser);
        queryClient.setQueryData(["auth-profile", user?.id], mergedUser);
        const names = getInitialNames(mergedUser);
        const newFull = [names.first_name, names.last_name].filter(Boolean).join(" ").trim();
        const newMobile = mergedUser.mobile_no || "";
        setForm({ fullName: newFull, mobile_no: newMobile });
      }
      toast.success("Profile updated successfully");
      setIsEditingMode(false);
    },
    onError: e => toast.error(parseApiError(e))
  });

  const handleProfileSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasChanges) {
      toast.info("No changes to save");
      return;
    }
    const trimmed = form.fullName.trim();
    if (!trimmed) {
      toast.error("Full name cannot be empty");
      return;
    }
    const trimmedMobile = form.mobile_no.trim();
    if (trimmedMobile) {
      const phoneRegex = /^[0-9+() -]{7,20}$/;
      if (!phoneRegex.test(trimmedMobile)) {
        toast.error("Please enter a valid mobile number (7-20 digits).");
        return;
      }
    }
    const parts = trimmed.split(/\s+/);
    const firstName = parts[0] || "";
    const lastName = parts.slice(1).join(" ");
    save.mutate({
      first_name: firstName,
      last_name: lastName,
      mobile_no: trimmedMobile,
    });
  };

  if (!user || !currentUser) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
      </div>
    );
  }

  const tabs = [
    { id: "profile", label: "Profile", icon: UserRound },
    { id: "security", label: "Security", icon: Lock },
    { id: "notifications", label: "Notifications", icon: Bell },
    { id: "brand-identity", label: "Brand Identity", icon: Sparkles },
    { id: "connect-socials", label: "Connect Socials", icon: Globe2 },
    { id: "connect-sender-ids", label: "Connect Sender IDs", icon: Mail },
  ];

  const extendedUser = currentUser as ExtendedAuthUser;

  const organizationName =
    extendedUser.organization_name ||
    extendedUser.organizationName ||
    extendedUser.organization?.name ||
    "";

  const mobileNumber =
    extendedUser.mobile_no ||
    extendedUser.phone_no ||
    extendedUser.phone ||
    extendedUser.mobile_number ||
    extendedUser.mobile ||
    "";

  return (
    <div>
      <div className="flex items-start justify-between">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 dark:bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-600"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />LIVE WORKSPACE</span>
          <h1 className="sa-title mt-2 normal-case">Account Settings</h1>
          <p className="sa-subtitle mt-1">{(currentUser.role || "USER").replaceAll("_", " ")} · {currentUser.email || ""}</p>
        </div>
        <DarkModeToggle />
      </div>

      <section className="sa-card mt-7 grid overflow-hidden md:grid-cols-[245px_1fr]">
        <aside className="border-b border-slate-200 p-4 md:border-b-0 md:border-r dark:border-white/10">
          {tabs.map(t => (
            <button
              onClick={() => setActiveTab(t.id)}
              className={`flex w-full items-center gap-3 rounded-xl px-4 py-3.5 text-left ${activeTab === t.id ? "bg-blue-50 font-semibold text-blue-600 dark:bg-blue-500/10 dark:text-blue-400" : "text-slate-400 hover:bg-slate-50 dark:hover:bg-white/5"}`}
              key={t.id}
            >
              <t.icon size={20} />
              {t.label}
            </button>
          ))}
        </aside>

        {/* ── Right column: all tab content panels ── */}
        <div className="min-w-0 overflow-y-auto">

          {activeTab === "profile" && (
            <motion.form
              initial={{ opacity: 0, x: 8 }}
              animate={{ opacity: 1, x: 0 }}
              className="p-6 sm:p-10"
              onSubmit={handleProfileSubmit}
            >
              <div className="mb-6">
                <h2 className="text-xl font-bold">Profile information</h2>
              </div>

              <div className="border border-slate-200 dark:border-white/10 rounded-2xl px-5">
                <ProfileField
                  icon={UserIcon}
                  label="Full Name"
                  value={isEditingMode ? form.fullName : (initialFullName || "—")}
                  isEditingMode={isEditingMode}
                  isEditable
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                />
                <ProfileField
                  icon={Mail}
                  label="Email Address"
                  value={currentUser.email || "—"}
                  isEditingMode={isEditingMode}
                  isEditable={false}
                />
                <ProfileField
                  icon={Phone}
                  label="Mobile Number"
                  value={isEditingMode ? form.mobile_no : (mobileNumber || "—")}
                  isEditingMode={isEditingMode}
                  isEditable
                  onChange={(e) => setForm({ ...form, mobile_no: e.target.value })}
                />
                <ProfileField
                  icon={ShieldCheck}
                  label="Role"
                  value={(currentUser.role || "USER").replaceAll("_", " ")}
                  isEditingMode={isEditingMode}
                  isEditable={false}
                />
                <ProfileField
                  icon={Calendar}
                  label="Subscription Start Date"
                  value={subscriptionStartDate}
                  isEditingMode={isEditingMode}
                  isEditable={false}
                />
                <ProfileField
                  icon={Calendar}
                  label="Subscription Expire Date"
                  value={subscriptionExpireDate}
                  isEditingMode={isEditingMode}
                  isEditable={false}
                />
                <ProfileField
                  icon={Building2}
                  label="Organization Name"
                  value={organizationName || "—"}
                  isEditingMode={isEditingMode}
                  isEditable={false}
                />
              </div>

              <div className="mt-8 flex items-center gap-4">
                {!isEditingMode ? (
                  <button
                    type="button"
                    onClick={() => {
                      setForm({ fullName: initialFullName, mobile_no: initialMobile });
                      setIsEditingMode(true);
                    }}
                    className="primary-button bg-blue-600 px-6 hover:bg-blue-700"
                  >
                    <Pencil size={18} className="mr-2 inline" />
                    Edit profile
                  </button>
                ) : (
                  <>
                    <button
                      type="submit"
                      className="primary-button bg-blue-600 px-6 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
                      disabled={save.isPending || !hasChanges}
                    >
                      {save.isPending ? (
                        <>
                          <Loader2 size={18} className="mr-2 inline animate-spin" />
                          Saving...
                        </>
                      ) : (
                        <>
                          <Save size={18} className="mr-2 inline" />
                          Save changes
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setForm({ fullName: initialFullName, mobile_no: initialMobile });
                        setIsEditingMode(false);
                      }}
                      className="rounded-xl px-5 py-2.5 font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                    >
                      Cancel
                    </button>
                  </>
                )}
              </div>
            </motion.form>
          )}

          {activeTab === "security" && (
            <motion.div
              initial={{ opacity: 0, x: 8 }}
              animate={{ opacity: 1, x: 0 }}
              className="p-6 sm:p-10"
            >
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-xl font-bold">Security Settings</h2>
              </div>

              <div className="border border-slate-200 dark:border-white/10 rounded-2xl overflow-hidden">
                <button
                  onClick={() => setIsPasswordOpen(!isPasswordOpen)}
                  className="flex w-full items-center justify-between p-5 text-left font-semibold text-slate-900 dark:text-white hover:bg-slate-50 dark:hover:bg-white/5 transition-colors"
                >
                  <span>Change Password</span>
                  {isPasswordOpen ? <ChevronUp size={20} className="text-slate-500" /> : <ChevronDown size={20} className="text-slate-500" />}
                </button>

                <AnimatePresence>
                  {isPasswordOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      className="overflow-hidden"
                    >
                      <div className="p-5 border-t border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-slate-900/50">
                        <div className="space-y-5">
                          <div>
                            <label className="mb-2 block text-sm font-medium text-slate-900 dark:text-white">Current Password</label>
                            <div className="relative">
                              <input type={showCurrent ? "text" : "password"} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-slate-900 shadow-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white pr-10" />
                              <button type="button" onClick={() => setShowCurrent(!showCurrent)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200">
                                {showCurrent ? <EyeOff size={18} /> : <Eye size={18} />}
                              </button>
                            </div>
                          </div>
                          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                            <div>
                              <label className="mb-2 block text-sm font-medium text-slate-900 dark:text-white">New Password</label>
                              <div className="relative">
                                <input type={showNew ? "text" : "password"} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-slate-900 shadow-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white pr-10" />
                                <button type="button" onClick={() => setShowNew(!showNew)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200">
                                  {showNew ? <EyeOff size={18} /> : <Eye size={18} />}
                                </button>
                              </div>
                            </div>
                            <div>
                              <label className="mb-2 block text-sm font-medium text-slate-900 dark:text-white">Confirm Password</label>
                              <div className="relative">
                                <input type={showConfirm ? "text" : "password"} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-slate-900 shadow-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white pr-10" />
                                <button type="button" onClick={() => setShowConfirm(!showConfirm)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200">
                                  {showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}
                                </button>
                              </div>
                            </div>
                          </div>
                          <div className="flex justify-end mt-6">
                            <button type="button" className="rounded-lg bg-emerald-600 px-5 py-2.5 font-semibold text-white transition-colors hover:bg-emerald-700 shadow-sm" onClick={() => { toast.success("Password updated successfully."); setIsPasswordOpen(false); }}>
                              Save changes
                            </button>
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </motion.div>
          )}

          {activeTab === "notifications" && (
            <motion.div
              initial={{ opacity: 0, x: 8 }}
              animate={{ opacity: 1, x: 0 }}
              className="p-6 sm:p-10"
            >
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-xl font-bold">Notification Preferences</h2>
              </div>

              <div className="space-y-6">
                {currentUser.role === "USER" ? (
                  <div className="border border-slate-200 dark:border-white/10 rounded-2xl p-5 space-y-5">
                    <h3 className="font-semibold text-slate-900 dark:text-white">Tasks & Assignments</h3>

                    <label className="flex items-start gap-3 cursor-pointer group">
                      <input type="checkbox" defaultChecked className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600 bg-white" />
                      <div>
                        <div className="font-medium text-slate-900 dark:text-white text-sm group-hover:text-blue-600 transition-colors">New Task Assigned</div>
                        <div className="text-sm text-slate-500 dark:text-slate-400">Get notified when an admin gives you a new task.</div>
                      </div>
                    </label>

                    <label className="flex items-start gap-3 cursor-pointer group">
                      <input type="checkbox" defaultChecked className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600 bg-white" />
                      <div>
                        <div className="font-medium text-slate-900 dark:text-white text-sm group-hover:text-blue-600 transition-colors">Task Approved or Rejected</div>
                        <div className="text-sm text-slate-500 dark:text-slate-400">Get notified when an admin approves or rejects your task submission.</div>
                      </div>
                    </label>
                  </div>
                ) : (
                  <div className="text-sm text-slate-500 dark:text-slate-400">No notification preferences available for your role.</div>
                )}
              </div>

              <div className="mt-8 flex items-center gap-4">
                <button
                  type="button"
                  className="primary-button bg-blue-600 px-6 hover:bg-blue-700"
                  onClick={() => toast.success("Notification preferences saved.")}
                >
                  <Save size={18} className="mr-2 inline" />
                  Save preferences
                </button>
              </div>
            </motion.div>
          )}

          {activeTab === "brand-identity" && <BrandIdentityTab />}
          {activeTab === "connect-socials" && <ConnectSocialsTab />}
          {activeTab === "connect-sender-ids" && <ConnectSenderIDsPanel />}

        </div>{/* end right column */}
      </section>
    </div>
  );
}

// ─── Brand Identity Tab ───────────────────────────────────────────────────────

type BrandReferenceImage = {
  url: string;
  asset_id?: string | null;
  name?: string;
};

type BrandIdentity = {
  brand_description: string;
  target_audience: string;
  tone: string;
  content_pillars: string;
  unique_value: string;
  guidelines: string;
  call_to_action: string;
  logo_url: string;
  logo_asset: string | null;
  include_logo_in_images: boolean;
  reference_images: BrandReferenceImage[];
  include_reference_images: boolean;
  brand_colors: string[];
  visual_style: string;
};

const TONE_OPTIONS = [
  "Friendly", "Professional", "Bold", "Luxury", "Playful",
  "Educational", "Inspirational", "Witty", "Technical",
  "Trustworthy", "Casual", "Premium"
];

const EMPTY_BI: BrandIdentity = {
  brand_description: "",
  target_audience: "",
  tone: "",
  content_pillars: "",
  unique_value: "",
  guidelines: "",
  call_to_action: "",
  logo_url: "",
  logo_asset: null,
  include_logo_in_images: false,
  reference_images: [],
  include_reference_images: false,
  brand_colors: [],
  visual_style: "",
};

function QuestionBlock({
  label,
  hint,
  value,
  isEditingMode,
  placeholder,
  onChange,
}: {
  label: string;
  hint: string;
  value: string;
  isEditingMode: boolean;
  placeholder: string;
  onChange: React.ChangeEventHandler<HTMLTextAreaElement>;
}) {
  return (
    <div className="bi-question">
      <label className="bi-label">{label}</label>
      <p className="bi-hint">{hint}</p>
      {isEditingMode ? (
        <textarea
          rows={3}
          className="bi-textarea"
          placeholder={placeholder}
          value={value}
          onChange={onChange}
        />
      ) : (
        <div className="mt-2 text-sm font-medium text-slate-800 dark:text-slate-200">
          {value || <span className="text-slate-400 italic">Not provided</span>}
        </div>
      )}
    </div>
  );
}

function BrandIdentityTab() {
  const qc = useQueryClient();
  const [form, setForm] = useState<BrandIdentity>(EMPTY_BI);
  const [selectedTones, setSelectedTones] = useState<string[]>([]);
  const [isEditingMode, setIsEditingMode] = useState(false);
  const [colorDraft, setColorDraft] = useState("#2563EB");
  const [uploadingTarget, setUploadingTarget] = useState<"logo" | "reference" | null>(null);
  const [pickerTarget, setPickerTarget] = useState<"logo" | "reference" | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const refInputRef = useRef<HTMLInputElement>(null);

  // Fetch existing brand identity on mount
  useQuery({
    queryKey: ["brand-identity"],
    queryFn: async () => {
      const res = await apiClient.get<BrandIdentity>("/api/auth/brand-identity/");
      const merged: BrandIdentity = {
        ...EMPTY_BI,
        ...res.data,
        logo_url: res.data.logo_url || "",
        logo_asset: res.data.logo_asset || null,
        include_logo_in_images: Boolean(res.data.include_logo_in_images),
        reference_images: Array.isArray(res.data.reference_images) ? res.data.reference_images : [],
        include_reference_images: Boolean(res.data.include_reference_images),
        brand_colors: Array.isArray(res.data.brand_colors) ? res.data.brand_colors : [],
        visual_style: res.data.visual_style || "",
      };
      setForm(merged);
      setSelectedTones(merged.tone ? merged.tone.split(", ").filter(Boolean) : []);

      const hasData =
        Object.values(merged).some(v => typeof v === "string" && v.trim().length > 0) ||
        merged.brand_colors.length > 0 ||
        merged.reference_images.length > 0;
      setIsEditingMode(!hasData);

      return merged;
    },
  });

  const assetPickerQuery = useQuery({
    queryKey: ["brand-identity-asset-picker"],
    queryFn: async (): Promise<PickerAsset[]> => {
      const res = await apiClient.get<{ results?: PickerAsset[] } | PickerAsset[]>("/api/assets/", {
        params: { type: "IMAGE", size: 50 },
      });
      return Array.isArray(res.data) ? res.data : (res.data.results ?? []);
    },
    enabled: pickerTarget !== null,
  });

  const save = useMutation({
    mutationFn: () =>
      apiClient.put("/api/auth/brand-identity/", { ...form, tone: selectedTones.join(", ") }),
    onSuccess: () => {
      toast.success("Brand identity saved! AI will now use this to generate content.");
      setIsEditingMode(false);
      void qc.invalidateQueries({ queryKey: ["brand-identity"] });
      void qc.invalidateQueries({ queryKey: ["ai-image-estimate"] });
    },
    onError: (e) => toast.error(parseApiError(e)),
  });

  const handleUploadBrandImage = async (file: File, target: "logo" | "reference") => {
    setUploadingTarget(target);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("name", target === "logo" ? `Brand Logo - ${file.name}` : `Brand Ref - ${file.name}`);
      fd.append("asset_type", "IMAGE");
      const res = await apiClient.post<{ id: string; name: string; file_url: string }>("/api/assets/", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      if (target === "logo") {
        setForm(f => ({
          ...f,
          logo_url: res.data.file_url,
          logo_asset: res.data.id,
          include_logo_in_images: true,
        }));
        toast.success("Brand logo uploaded & ready to inject.");
      } else {
        setForm(f => ({
          ...f,
          reference_images: [
            ...f.reference_images,
            { url: res.data.file_url, asset_id: res.data.id, name: res.data.name },
          ].slice(0, 6),
          include_reference_images: true,
        }));
        toast.success("Reference image uploaded & injected.");
      }
      void qc.invalidateQueries({ queryKey: ["brand-identity-asset-picker"] });
    } catch (e) {
      toast.error(parseApiError(e));
    } finally {
      setUploadingTarget(null);
    }
  };

  const handlePickExistingAsset = (asset: { id: string; name: string; file_url: string }) => {
    if (pickerTarget === "logo") {
      setForm(f => ({
        ...f,
        logo_url: asset.file_url,
        logo_asset: asset.id,
        include_logo_in_images: true,
      }));
    } else if (pickerTarget === "reference") {
      setForm(f => {
        if (f.reference_images.some(item => item.url === asset.file_url)) return f;
        return {
          ...f,
          reference_images: [
            ...f.reference_images,
            { url: asset.file_url, asset_id: asset.id, name: asset.name },
          ].slice(0, 6),
          include_reference_images: true,
        };
      });
    }
    setPickerTarget(null);
  };

  const addColor = () => {
    const clean = colorDraft.trim();
    if (!clean) return;
    setForm(f => (f.brand_colors.includes(clean) ? f : { ...f, brand_colors: [...f.brand_colors, clean].slice(0, 12) }));
  };

  const toggleTone = (t: string) =>
    setSelectedTones(prev =>
      prev.includes(t) ? prev.filter(x => x !== t) : prev.length < 5 ? [...prev, t] : prev
    );

  const field = (key: "brand_description" | "target_audience" | "content_pillars" | "unique_value" | "guidelines" | "call_to_action" | "visual_style") =>
    (e: React.ChangeEvent<HTMLTextAreaElement>) =>
      setForm(f => ({ ...f, [key]: e.target.value }));

  return (
    <motion.div
      initial={{ opacity: 0, x: 8 }}
      animate={{ opacity: 1, x: 0 }}
      className="mt-6"
    >
      <div className="sa-card p-6 sm:p-10">
        <div className="mb-8 flex items-start justify-between">
          <div>
            <h2 className="text-xl font-bold dark:text-white">Brand Identity</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              These answers shape how the AI generates content, images, and captions for your brand.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-purple-50 px-3 py-1.5 text-xs font-semibold text-purple-700 dark:bg-purple-500/10 dark:text-purple-400">
            <Sparkles size={13} /> AI-Powered
          </span>
        </div>

        <div className="space-y-8">
          <QuestionBlock
            label="1. What does your brand do?"
            hint="Describe your business, products, or services in 1–2 sentences."
            value={form.brand_description}
            isEditingMode={isEditingMode}
            placeholder="e.g. We are a fintech startup that simplifies personal budgeting for millennials..."
            onChange={field("brand_description")}
          />

          <QuestionBlock
            label="2. Who is your target audience?"
            hint="Include age, profession, interests, or industry if relevant."
            value={form.target_audience}
            isEditingMode={isEditingMode}
            placeholder="e.g. Working professionals aged 25–40 who are interested in personal finance..."
            onChange={field("target_audience")}
          />

          {/* Q3 – Tone chips */}
          <div className="bi-question">
            <label className="bi-label">3. How do you want your brand to sound on social media?</label>
            <p className="bi-hint">Choose up to 5 tones that represent your brand voice.</p>
            {isEditingMode ? (
              <>
                <div className="mt-3 flex flex-wrap gap-2">
                  {TONE_OPTIONS.map(t => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => toggleTone(t)}
                      className={`rounded-full border px-4 py-1.5 text-sm font-medium transition-all ${selectedTones.includes(t)
                        ? "border-purple-500 bg-purple-600 text-white shadow-sm"
                        : "border-slate-200 bg-white text-slate-600 hover:border-purple-300 hover:bg-purple-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-300"
                        }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                {selectedTones.length > 0 && (
                  <p className="mt-2 text-xs text-slate-500">Selected: {selectedTones.join(", ")}</p>
                )}
              </>
            ) : (
              <div className="mt-2 flex flex-wrap gap-2">
                {selectedTones.length > 0 ? (
                  selectedTones.map(t => (
                    <span key={t} className="rounded-full border border-purple-200 bg-purple-50 px-3 py-1 text-sm font-medium text-purple-700 dark:border-purple-500/20 dark:bg-purple-500/10 dark:text-purple-400">
                      {t}
                    </span>
                  ))
                ) : (
                  <span className="text-sm font-medium text-slate-400 italic">Not provided</span>
                )}
              </div>
            )}
          </div>

          <QuestionBlock
            label="4. What topics should your content focus on?"
            hint="List 3–5 content pillars or themes your brand regularly talks about."
            value={form.content_pillars}
            isEditingMode={isEditingMode}
            placeholder="e.g. Personal finance tips, Investment basics, Financial freedom stories..."
            onChange={field("content_pillars")}
          />

          <QuestionBlock
            label="5. What makes your brand different from competitors?"
            hint="What is your unique value or key message?"
            value={form.unique_value}
            isEditingMode={isEditingMode}
            placeholder="e.g. We are the only app with AI-powered budgeting that works offline..."
            onChange={field("unique_value")}
          />

          <QuestionBlock
            label="6. Are there any words, phrases, or styles the AI should always use or avoid?"
            hint="e.g. Avoid jargon, use simple language, don't use emojis, always sound optimistic."
            value={form.guidelines}
            isEditingMode={isEditingMode}
            placeholder="e.g. Always use 'grow your wealth' instead of 'get rich'. Never use slang."
            onChange={field("guidelines")}
          />

          <QuestionBlock
            label="7. What action should your social media posts encourage?"
            hint="e.g. Follow, Comment, Share, Visit Website, Book a Demo, Buy Now, Save the Post."
            value={form.call_to_action}
            isEditingMode={isEditingMode}
            placeholder="e.g. Visit our website to start your free trial."
            onChange={field("call_to_action")}
          />

          {/* Q8 – Visual Style */}
          <QuestionBlock
            label="8. What is your brand's visual style?"
            hint="Describe preferred photography style, lighting, aesthetic, or composition for AI-generated images."
            value={form.visual_style}
            isEditingMode={isEditingMode}
            placeholder="e.g. Clean minimalist product photography, warm natural sunlight, crisp modern editorial aesthetic..."
            onChange={field("visual_style")}
          />

          {/* Q9 – Brand Colors */}
          <div className="bi-question">
            <label className="bi-label">9. Brand Colors</label>
            <p className="bi-hint">Add your primary and accent hex colors so AI images stay on-palette.</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {form.brand_colors.map(color => (
                <span
                  key={color}
                  className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-200"
                >
                  <span className="h-3.5 w-3.5 rounded-full border border-slate-300" style={{ backgroundColor: color }} />
                  {color}
                  {isEditingMode && (
                    <button
                      type="button"
                      onClick={() => setForm(f => ({ ...f, brand_colors: f.brand_colors.filter(c => c !== color) }))}
                      className="text-slate-400 hover:text-red-500"
                    >
                      <X size={12} />
                    </button>
                  )}
                </span>
              ))}
              {!isEditingMode && form.brand_colors.length === 0 && (
                <span className="text-sm font-medium text-slate-400 italic">Not provided</span>
              )}
            </div>
            {isEditingMode && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  type="color"
                  value={/^#[0-9A-Fa-f]{6}$/.test(colorDraft) ? colorDraft : "#2563EB"}
                  onChange={(e) => setColorDraft(e.target.value)}
                  className="h-9 w-10 cursor-pointer rounded border border-slate-200 bg-white p-0.5"
                />
                <input
                  type="text"
                  value={colorDraft}
                  onChange={(e) => setColorDraft(e.target.value)}
                  placeholder="#2563EB"
                  className="h-9 w-32 rounded-lg border border-slate-200 bg-white px-3 text-sm dark:border-white/10 dark:bg-slate-900"
                />
                <button
                  type="button"
                  onClick={addColor}
                  className="secondary-button flex items-center gap-1 px-3 py-1.5 text-xs"
                >
                  <Plus size={14} /> Add Color
                </button>
              </div>
            )}
          </div>

          {/* Q10 – Brand Logo & Visual Reference Injection */}
          <div className="bi-question space-y-5 rounded-2xl border border-slate-200 bg-slate-50/70 p-5 dark:border-white/10 dark:bg-white/5">
            <div>
              <label className="bi-label">10. Brand Logo & Reference Images Injection</label>
              <p className="bi-hint">
                Inject your brand logo or brand visual reference images so AI image generators incorporate them automatically.
              </p>
              <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                <span>
                  Note: Injecting a brand logo or reference images into AI image generation requires extra tokens and will consume additional AI credits per generated image.
                </span>
              </div>
            </div>

            {/* Brand Logo */}
            <div className="space-y-3 border-t border-slate-200/80 pt-4 dark:border-white/10">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-800 dark:text-white">Brand Logo</span>
                {isEditingMode && (
                  <div className="flex flex-wrap gap-2">
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadBrandImage(f, "logo");
                        e.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      disabled={uploadingTarget === "logo"}
                      onClick={() => logoInputRef.current?.click()}
                      className="secondary-button flex items-center gap-1.5 px-3 py-1.5 text-xs"
                    >
                      <Upload size={13} />
                      {uploadingTarget === "logo" ? "Uploading…" : "Inject Brand Logo"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPickerTarget("logo")}
                      className="secondary-button flex items-center gap-1.5 px-3 py-1.5 text-xs"
                    >
                      <ImageIcon size={13} /> Choose from Asset Library
                    </button>
                    {form.logo_url && (
                      <button
                        type="button"
                        onClick={() => setForm(f => ({ ...f, logo_url: "", logo_asset: null, include_logo_in_images: false }))}
                        className="text-xs font-semibold text-red-500 hover:underline"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                )}
              </div>

              {form.logo_url ? (
                <div className="flex flex-wrap items-center gap-4">
                  <NextImage
                    unoptimized
                    src={resolveApiUrl(form.logo_url) || form.logo_url}
                    alt="Brand Logo"
                    width={64}
                    height={64}
                    className="h-16 w-16 rounded-xl border border-slate-200 bg-white object-contain p-1.5"
                  />
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      disabled={!isEditingMode}
                      checked={form.include_logo_in_images}
                      onChange={(e) => setForm(f => ({ ...f, include_logo_in_images: e.target.checked }))}
                      className="h-4 w-4 rounded border-slate-300 text-purple-600"
                    />
                    Inject logo as visual reference in AI Image Generator (uses extra credits)
                  </label>
                </div>
              ) : (
                <p className="text-xs italic text-slate-400">No brand logo injected.</p>
              )}
            </div>

            {/* Additional Reference Images */}
            <div className="space-y-3 border-t border-slate-200/80 pt-4 dark:border-white/10">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-800 dark:text-white">
                  Reference Images ({form.reference_images.length}/6)
                </span>
                {isEditingMode && (
                  <div className="flex flex-wrap gap-2">
                    <input
                      ref={refInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadBrandImage(f, "reference");
                        e.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      disabled={uploadingTarget === "reference" || form.reference_images.length >= 6}
                      onClick={() => refInputRef.current?.click()}
                      className="secondary-button flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-50"
                    >
                      <Upload size={13} />
                      {uploadingTarget === "reference" ? "Uploading…" : "Inject Reference Image"}
                    </button>
                    <button
                      type="button"
                      disabled={form.reference_images.length >= 6}
                      onClick={() => setPickerTarget("reference")}
                      className="secondary-button flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-50"
                    >
                      <ImageIcon size={13} /> Pick from Asset Library
                    </button>
                  </div>
                )}
              </div>

              {form.reference_images.length > 0 ? (
                <>
                  <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
                    {form.reference_images.map((refImg, idx) => (
                      <div key={`${refImg.url}-${idx}`} className="relative overflow-hidden rounded-xl border border-slate-200 bg-white">
                        <NextImage
                          unoptimized
                          src={resolveApiUrl(refImg.url) || refImg.url}
                          alt={refImg.name || `Reference ${idx + 1}`}
                          width={160}
                          height={80}
                          className="h-20 w-full object-cover"
                        />
                        {isEditingMode && (
                          <button
                            type="button"
                            onClick={() =>
                              setForm(f => {
                                const next = f.reference_images.filter((_, i) => i !== idx);
                                return {
                                  ...f,
                                  reference_images: next,
                                  include_reference_images: next.length > 0 ? f.include_reference_images : false,
                                };
                              })
                            }
                            className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-black/60 text-white hover:bg-red-600"
                          >
                            <X size={11} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      disabled={!isEditingMode}
                      checked={form.include_reference_images}
                      onChange={(e) => setForm(f => ({ ...f, include_reference_images: e.target.checked }))}
                      className="h-4 w-4 rounded border-slate-300 text-purple-600"
                    />
                    Inject reference images during AI image generation (uses extra credits)
                  </label>
                </>
              ) : (
                <p className="text-xs italic text-slate-400">No brand reference images injected.</p>
              )}
            </div>
          </div>
        </div>

        {/* Asset Library Picker Modal for Logo / Reference Images */}
        {pickerTarget && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm">
            <div className="w-full max-w-2xl overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-[#0c1222]">
              <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 dark:border-white/10">
                <h3 className="font-bold text-slate-900 dark:text-white">
                  {pickerTarget === "logo" ? "Select Brand Logo from Asset Library" : "Select Reference Image from Asset Library"}
                </h3>
                <button type="button" onClick={() => setPickerTarget(null)} className="icon-button">
                  <X size={18} />
                </button>
              </div>
              <div className="max-h-96 overflow-y-auto p-6">
                {assetPickerQuery.isLoading ? (
                  <p className="text-sm text-slate-500">Loading image assets…</p>
                ) : !(assetPickerQuery.data ?? []).length ? (
                  <p className="text-sm text-slate-500">No image assets found in your Asset Library.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {(assetPickerQuery.data ?? []).map((asset) => (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() => handlePickExistingAsset(asset)}
                        className="group overflow-hidden rounded-xl border border-slate-200 text-left transition hover:border-purple-500"
                      >
                        <NextImage
                          unoptimized
                          src={resolveApiUrl(asset.file_url) || asset.file_url}
                          alt={asset.name}
                          width={240}
                          height={112}
                          className="h-28 w-full object-cover"
                        />
                        <p className="truncate p-2 text-xs font-semibold text-slate-700 dark:text-slate-200">{asset.name}</p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="mt-10 flex items-center gap-4 border-t border-slate-100 pt-8 dark:border-white/10">
          {isEditingMode ? (
            <>
              <button
                type="button"
                onClick={() => save.mutate()}
                disabled={save.isPending}
                className="primary-button bg-purple-600 px-8 hover:bg-purple-700"
              >
                <Save size={18} className="mr-2 inline" />
                {save.isPending ? "Saving…" : "Save Brand Identity"}
              </button>
              <button
                type="button"
                onClick={() => setIsEditingMode(false)}
                className="text-sm font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
              >
                Cancel
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setIsEditingMode(true)}
                className="primary-button bg-white text-slate-700 border border-slate-200 px-8 hover:bg-slate-50 dark:bg-slate-800 dark:text-white dark:border-white/10 dark:hover:bg-slate-700"
              >
                <Pencil size={18} className="mr-2 inline" />
                Edit Brand Identity
              </button>
              <p className="text-xs text-slate-400">
                These settings are used by the AI every time content is generated.
              </p>
            </>
          )}
        </div>
      </div>
    </motion.div>
  );
}

// ─── Connect Socials Tab ──────────────────────────────────────────────────────

function ConnectSocialsTab() {
  const [loading, setLoading] = useState<string | null>(null);
  const client = useQueryClient();

  const { data: connections } = useQuery({
    queryKey: ["social-connections"],
    queryFn: async (): Promise<SocialConnection[]> => {
      const res = await apiClient.get<SocialConnection[] | { results?: SocialConnection[] }>("/api/integrations/social/connections/");
      return Array.isArray(res.data) ? res.data : (res.data.results ?? []);
    }
  });

  const disconnectMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/api/integrations/social/connections/${id}/`),
    onSuccess: () => {
      toast.success("Disconnected successfully");
      void client.invalidateQueries({ queryKey: ["social-connections"] });
      setLoading(null);
    },
    onError: (e) => {
      toast.error(parseApiError(e));
      setLoading(null);
    }
  });

  const connect = async (provider: string) => {
    try {
      setLoading(provider);
      const res = await apiClient.get<{ authorization_url: string }>(`/api/integrations/social/connections/connect/${provider}/`, {
        headers: { Accept: "application/json" }
      });
      if (res.data.authorization_url) {
        window.location.assign(res.data.authorization_url);
      }
    } catch {
      toast.error("Failed to initiate connection");
      setLoading(null);
    }
  };

  const disconnect = (provider: string, connectionId: string) => {
    setLoading(provider);
    disconnectMutation.mutate(connectionId);
  };

  const platforms = [
    { id: "instagram", name: "Instagram", icon: Instagram, color: "text-pink-600", bg: "bg-pink-50 dark:bg-pink-500/10", scope: "Requires basic profile & publishing access." },
    { id: "facebook", name: "Facebook", icon: Facebook, color: "text-blue-600", bg: "bg-blue-50 dark:bg-blue-500/10", scope: "Requires page management & publishing access." },
    { id: "linkedin", name: "LinkedIn", icon: Linkedin, color: "text-blue-700", bg: "bg-blue-50 dark:bg-blue-500/10", scope: "Requires organization page management access." },
    { id: "x", name: "X (Twitter)", icon: Twitter, color: "text-slate-900 dark:text-white", bg: "bg-slate-100 dark:bg-white/5", scope: "Requires tweet scheduling & publishing access." },
  ].map(p => {
    const conn = (connections || []).find((c) => c.platform.toLowerCase() === p.id.toLowerCase());
    return {
      ...p,
      connected: !!conn,
      connectionId: conn?.id,
      username: conn?.account_name || "",
    };
  });

  return (
    <motion.div initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} className="p-6 sm:p-10">
      <div className="mb-6">
        <h2 className="text-xl font-bold">Connect Socials</h2>
        <p className="mt-1 text-sm text-slate-500">
          Connect your organization&apos;s social media accounts to enable direct publishing and analytics across your workspace.
        </p>
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        {platforms.map(p => (
          <div key={p.id} className="border border-slate-200 dark:border-white/10 rounded-2xl p-5 flex flex-col justify-between">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-4">
                <span className={`grid h-12 w-12 place-items-center rounded-xl ${p.bg} ${p.color}`}>
                  <p.icon size={24} />
                </span>
                <div>
                  <h3 className="font-semibold text-slate-900 dark:text-white">{p.name}</h3>
                  {p.connected ? (
                    <p className="text-sm text-slate-500">Connected as <span className="font-medium text-slate-900 dark:text-white">{p.username}</span></p>
                  ) : (
                    <p className="text-sm text-slate-500">Not Connected</p>
                  )}
                </div>
              </div>
              <div className="group relative">
                <Info size={16} className="text-slate-400 hover:text-slate-600 cursor-help" />
                <div className="absolute right-0 top-full mt-2 w-48 rounded-lg bg-slate-800 p-2 text-xs text-white opacity-0 transition-opacity group-hover:opacity-100 pointer-events-none z-10 shadow-lg">
                  {p.scope}
                </div>
              </div>
            </div>

            <div className="mt-6 flex justify-end">
              {p.connected ? (
                <button
                  onClick={() => p.connectionId && disconnect(p.id, p.connectionId)}
                  disabled={loading === p.id || disconnectMutation.isPending}
                  className="rounded-lg border border-slate-200 dark:border-white/10 px-5 py-2 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-red-50 hover:text-red-600 hover:border-red-200 dark:hover:bg-red-500/10 dark:hover:text-red-400 dark:hover:border-red-500/20 transition-colors disabled:opacity-50 flex items-center gap-2"
                >
                  {loading === p.id && <Loader2 size={16} className="animate-spin" />}
                  Disconnect
                </button>
              ) : (
                <button
                  onClick={() => connect(p.id)}
                  disabled={loading === p.id}
                  className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 transition-colors shadow-sm disabled:opacity-50 flex items-center gap-2"
                >
                  {loading === p.id && <Loader2 size={16} className="animate-spin" />}
                  Connect
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </motion.div>
  );
}

// ─── Connect Sender IDs Tab ───────────────────────────────────────────────────

function ConnectSenderIDsPanel() {
  const [activeModal, setActiveModal] = useState<"EMAIL" | "WHATSAPP" | "SMS" | "RCS" | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deletingDomain, setDeletingDomain] = useState<{ id: string; domain: string } | null>(null);
  const qc = useQueryClient();

  const { data: senderIdentities = [], isLoading: loadingIdentities } = useQuery({
    queryKey: ["sender-identities"],
    queryFn: async (): Promise<SenderIdentity[]> => {
      const res = await apiClient.get<SenderIdentity[]>("/api/communications/sender-identities/");
      return Array.isArray(res.data) ? res.data : [];
    },
  });

  const { data: senderDomains = [] } = useQuery({
    queryKey: ["sender-domains"],
    queryFn: async (): Promise<SenderDomain[]> => {
      const res = await apiClient.get<SenderDomain[]>("/api/communications/sender-domains/");
      return Array.isArray(res.data) ? res.data : [];
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/api/communications/sender-identities/${id}/`),
    onSuccess: () => {
      toast.success("Sender ID disconnected successfully");
      void qc.invalidateQueries({ queryKey: ["sender-identities"] });
      void qc.invalidateQueries({ queryKey: ["sender-domains"] });
      setDeletingId(null);
    },
    onError: (err) => {
      toast.error(parseApiError(err));
      setDeletingId(null);
    },
  });

  const deleteDomainMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/api/communications/sender-domains/${id}/`),
    onSuccess: () => {
      toast.success("Domain authentication removed successfully");
      void qc.invalidateQueries({ queryKey: ["sender-domains"] });
      void qc.invalidateQueries({ queryKey: ["sender-identities"] });
      setDeletingDomain(null);
    },
    onError: (err) => {
      toast.error(parseApiError(err));
      setDeletingDomain(null);
    },
  });

  const sendTestEmail = async (id: string, email: string) => {
    try {
      setTestingId(id);
      await apiClient.post(`/api/communications/sender-identities/${id}/test-email/`);
      toast.success(`Test email sent successfully from ${email}`);
      void qc.invalidateQueries({ queryKey: ["sender-identities"] });
    } catch (err) {
      toast.error(parseApiError(err));
    } finally {
      setTestingId(null);
    }
  };

  const emailIdentities = senderIdentities.filter((item) =>
    ["GMAIL", "MICROSOFT", "YAHOO", "CUSTOM_SMTP"].includes(item.provider)
  );

  const whatsappIdentities = senderIdentities.filter((item) =>
    ["WHATSAPP_CLOUD"].includes(item.provider)
  );

  const smsIdentities = senderIdentities.filter((item) =>
    ["FAST2SMS_RCS", "TWILIO_SMS", "CUSTOM_SMS"].includes(item.provider)
  );

  return (
    <motion.div initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} className="p-6 sm:p-10">
      {/* Header */}
      <div className="mb-8">
        <h2 className="text-xl font-bold text-slate-900 dark:text-white">Connect Sender IDs</h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Integrate your organization&apos;s communication channels to send emails, WhatsApp messages, and SMS. Connected accounts are shared across your organization.
        </p>
      </div>

      <div className="space-y-6">
        {/* Card 1: Sender Email & Verified Domains */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400">
                <Mail size={24} />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Sender Email & Domain ID</h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Verify ownership of your company domain (@company.com) & connect email accounts
                </p>
              </div>
            </div>

            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <button
                onClick={() => setActiveModal("EMAIL")}
                className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white shadow-md hover:bg-blue-700 transition"
              >
                Connect Email <ChevronRight size={14} />
              </button>
            </div>
          </div>

          {/* Verified Domains Sub-list */}
          {senderDomains.length > 0 && (
            <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">Verified Domains</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {senderDomains.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 dark:border-slate-800 dark:bg-slate-800/40"
                  >
                    <div className="flex items-center gap-2.5">
                      <Globe2 size={16} className="text-blue-600 dark:text-blue-400" />
                      <div>
                        <span className="text-xs font-bold text-slate-900 dark:text-white">{d.domain}</span>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          Record: {d.dns_record_type} @ {d.dns_record_name}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${d.status === "VERIFIED"
                            ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400"
                            : "bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400"
                          }`}
                      >
                        {d.status === "VERIFIED" ? <CheckCircle2 size={12} /> : null}
                        {d.status}
                      </span>
                      <button
                        title="Remove domain authentication"
                        onClick={() => setDeletingDomain({ id: d.id, domain: d.domain })}
                        className="flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-100 hover:border-rose-300 transition dark:border-rose-900/40 dark:bg-rose-950/30 dark:text-rose-400 dark:hover:bg-rose-900/40"
                      >
                        <Trash2 size={12} />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Connected Email Identities List */}
          {emailIdentities.length > 0 && (
            <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">Connected Sender Emails</h4>
              {emailIdentities.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 rounded-xl border border-slate-100 bg-slate-50/50 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-800/40"
                >
                  <div className="flex items-center gap-3">
                    <div className="grid h-8 w-8 place-items-center rounded-lg bg-blue-100 text-blue-600 dark:bg-blue-500/20 dark:text-blue-400 text-xs font-bold">
                      {item.provider.charAt(0)}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white">
                          {item.display_name ? `${item.display_name} (${item.email})` : item.email}
                        </span>
                        <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400">
                          {item.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Provider: {item.provider} • Connection: {item.connection_type}
                        {item.domain ? ` • Domain: ${item.domain}` : ""}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      disabled={testingId === item.id}
                      onClick={() => sendTestEmail(item.id, item.email)}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50 transition disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      {testingId === item.id ? <Loader2 size={12} className="animate-spin inline mr-1" /> : null}
                      Test Email
                    </button>
                    <button
                      disabled={deletingId === item.id || deleteMutation.isPending}
                      onClick={() => {
                        setDeletingId(item.id);
                        deleteMutation.mutate(item.id);
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-600 shadow-sm hover:bg-rose-50 transition disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-rose-400"
                    >
                      {deletingId === item.id ? <Loader2 size={12} className="animate-spin inline mr-1" /> : null}
                      Disconnect
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Card 2: WhatsApp Account */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400">
                <svg className="h-6 w-6 fill-current" viewBox="0 0 24 24">
                  <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c0-5.445 4.43-9.874 9.877-9.874 2.636 0 5.115 1.027 6.979 2.894a9.818 9.818 0 012.875 6.979c-.001 5.446-4.43 9.874-9.847 9.874" />
                </svg>
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">WhatsApp Account</h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Connect your WhatsApp Business account to send notifications, alerts, and campaigns.
                </p>
              </div>
            </div>

            <div className="flex flex-col items-end gap-1.5 shrink-0">
              {loadingIdentities ? (
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                  <Loader2 size={14} className="animate-spin" /> Checking...
                </span>
              ) : whatsappIdentities.length > 0 ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3.5 py-1.5 text-xs font-bold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400">
                  <CheckCircle2 size={14} /> Connected
                </span>
              ) : (
                <>
                  <button
                    onClick={() => setActiveModal("WHATSAPP")}
                    className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white shadow-md hover:bg-blue-700 transition"
                  >
                    Connect WhatsApp <ChevronRight size={14} />
                  </button>
                  <a
                    href="#"
                    onClick={(e) => { e.preventDefault(); setActiveModal("WHATSAPP"); }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Learn more <ExternalLink size={10} />
                  </a>
                </>
              )}
            </div>
          </div>

          {/* Connected WhatsApp Accounts List */}
          {whatsappIdentities.length > 0 && (
            <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">Connected WhatsApp Accounts</h4>
              {whatsappIdentities.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 rounded-xl border border-slate-100 bg-slate-50/50 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-800/40"
                >
                  <div className="flex items-center gap-3">
                    <div className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-100 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400">
                      <MessageSquare size={16} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white">
                          {item.display_name ? `${item.display_name} (${item.email})` : item.email}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${item.status === "CONNECTED"
                            ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400"
                            : "bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400"
                            }`}
                        >
                          {item.status}
                        </span>
                        {item.quality_rating && item.quality_rating !== "UNKNOWN" && (
                          <span
                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${item.quality_rating === "GREEN"
                              ? "bg-emerald-100 text-emerald-700"
                              : item.quality_rating === "YELLOW"
                                ? "bg-amber-100 text-amber-700"
                                : "bg-rose-100 text-rose-700"
                              }`}
                          >
                            Quality: {item.quality_rating}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Provider: WhatsApp Cloud API
                        {item.waba_id ? ` • WABA ID: ${item.waba_id}` : ""}
                        {item.phone_number_id ? ` • Phone ID: ${item.phone_number_id}` : ""}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setActiveModal("WHATSAPP")}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50 transition dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      Reconnect
                    </button>
                    <button
                      disabled={deletingId === item.id || deleteMutation.isPending}
                      onClick={() => {
                        setDeletingId(item.id);
                        deleteMutation.mutate(item.id);
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-600 shadow-sm hover:bg-rose-50 transition disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-rose-400"
                    >
                      {deletingId === item.id ? <Loader2 size={12} className="animate-spin inline mr-1" /> : null}
                      Disconnect
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Card 3: RCS Messaging */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-purple-50 text-purple-600 dark:bg-purple-500/10 dark:text-purple-400">
                <MessageSquareMore size={24} />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">RCS Messaging (Fast2SMS)</h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Connect your verified Fast2SMS Bot to send rich interactive cards, carousels, and action buttons.
                </p>
              </div>
            </div>

            <div className="flex flex-col items-end gap-1.5 shrink-0">
              {loadingIdentities ? (
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                  <Loader2 size={14} className="animate-spin" /> Checking...
                </span>
              ) : smsIdentities.length > 0 ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3.5 py-1.5 text-xs font-bold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400">
                  <CheckCircle2 size={14} /> Connected
                </span>
              ) : (
                <>
                  <button
                    onClick={() => setActiveModal("RCS")}
                    className="flex items-center gap-1.5 rounded-xl bg-purple-600 px-5 py-2.5 text-xs font-semibold text-white shadow-md hover:bg-purple-700 transition"
                  >
                    Connect RCS <ChevronRight size={14} />
                  </button>
                  <a
                    href="https://docs.fast2sms.com/reference/send-rcs-plain"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-purple-600 hover:underline dark:text-purple-400"
                  >
                    Learn more <ExternalLink size={10} />
                  </a>
                </>
              )}
            </div>
          </div>

          {/* Connected RCS Bots List */}
          {smsIdentities.length > 0 && (
            <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">Connected RCS Bots</h4>
              {smsIdentities.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 rounded-xl border border-slate-100 bg-slate-50/50 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-800/40"
                >
                  <div className="flex items-center gap-3">
                    <div className="grid h-8 w-8 place-items-center rounded-lg bg-purple-100 text-purple-600 dark:bg-purple-500/20 dark:text-purple-400">
                      <MessageSquare size={16} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white">
                          {item.display_name ? `${item.display_name}` : (item.bot_id || item.email)}
                        </span>
                        <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400">
                          {item.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Provider: {item.provider === "FAST2SMS_RCS" ? "Fast2SMS RCS" : item.provider} • Bot ID: {item.bot_id || item.email}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setActiveModal("RCS")}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50 transition dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      Reconnect
                    </button>
                    <button
                      disabled={deletingId === item.id || deleteMutation.isPending}
                      onClick={() => {
                        setDeletingId(item.id);
                        deleteMutation.mutate(item.id);
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-600 shadow-sm hover:bg-rose-50 transition disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-rose-400"
                    >
                      {deletingId === item.id ? <Loader2 size={12} className="animate-spin inline mr-1" /> : null}
                      Disconnect
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Connection Modals */}
      <ConnectEmailModal
        isOpen={activeModal === "EMAIL"}
        onClose={() => {
          setActiveModal(null);
          void qc.invalidateQueries({ queryKey: ["sender-domains"] });
        }}
        onSuccess={() => {
          void qc.invalidateQueries({ queryKey: ["sender-identities"] });
          void qc.invalidateQueries({ queryKey: ["sender-domains"] });
        }}
      />

      <ConnectWhatsAppModal
        isOpen={activeModal === "WHATSAPP"}
        onClose={() => setActiveModal(null)}
        onSuccess={() => void qc.invalidateQueries({ queryKey: ["sender-identities"] })}
      />

      <ConnectRCSModal
        isOpen={activeModal === "RCS" || activeModal === "SMS"}
        onClose={() => setActiveModal(null)}
        onSuccess={() => void qc.invalidateQueries({ queryKey: ["sender-identities"] })}
      />

      {/* Delete Domain Confirmation Modal */}
      {deletingDomain && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Remove Domain Authentication</h3>
              <button onClick={() => setDeletingDomain(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800">
                <X size={18} />
              </button>
            </div>
            <div className="py-5 text-sm text-slate-600 dark:text-slate-300 space-y-3">
              <p>Are you sure you want to remove domain <strong className="text-slate-900 dark:text-white">{deletingDomain.domain}</strong>?</p>
              <div className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 p-3 rounded-xl border border-rose-100 dark:border-rose-900/40">
                <strong>Warning:</strong> Deleting this domain will revoke its DKIM/SPF verification status. Emails sent from this domain will no longer be authenticated.
              </div>
            </div>
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                onClick={() => setDeletingDomain(null)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                disabled={deleteDomainMutation.isPending}
                onClick={() => deleteDomainMutation.mutate(deletingDomain.id)}
                className="flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-md hover:bg-rose-700 transition disabled:opacity-50"
              >
                {deleteDomainMutation.isPending ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                Remove Domain
              </button>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  );
}


