"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, MessageSquare, Loader2, ShieldCheck, Eye, EyeOff, Copy, Check, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { apiClient, parseApiError } from "@/services/api-client";

interface ConnectRCSModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  initialBotId?: string;
}

export function ConnectRCSModal({ isOpen, onClose, onSuccess, initialBotId }: ConnectRCSModalProps) {
  const [saving, setSaving] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [copied, setCopied] = useState(false);
  const [form, setForm] = useState({
    api_key: "",
    bot_id: initialBotId || "",
    display_name: "",
  });

  const webhookUrl = typeof window !== "undefined"
    ? `${window.location.origin}/api/communications/webhooks/fast2sms-rcs/`
    : "https://your-domain.com/api/communications/webhooks/fast2sms-rcs/";

  if (!isOpen) return null;

  async function handleConnect() {
    if (!form.api_key.trim()) {
      toast.error("Fast2SMS API Key is required.");
      return;
    }
    if (!form.bot_id.trim()) {
      toast.error("RCS Bot ID is required.");
      return;
    }

    setSaving(true);
    try {
      await apiClient.post("/api/communications/sender-identities/connect-rcs/", {
        api_key: form.api_key.trim(),
        bot_id: form.bot_id.trim(),
        display_name: form.display_name.trim(),
      });
      toast.success("Fast2SMS RCS connection established successfully!");
      onSuccess();
      onClose();
    } catch (err) {
      toast.error(parseApiError(err));
    } finally {
      setSaving(false);
    }
  }

  function handleCopyWebhook() {
    if (typeof navigator !== "undefined") {
      navigator.clipboard.writeText(webhookUrl);
      setCopied(true);
      toast.success("Webhook URL copied to clipboard!");
      setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 10 }}
          className="relative w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-6 py-4">
            <div className="flex items-center gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-xl bg-purple-50 text-purple-600 dark:bg-purple-500/10 dark:text-purple-400">
                <MessageSquare size={20} />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">Connect Fast2SMS RCS Bot</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">Customer-Owned Fast2SMS Account</p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-300"
            >
              <X size={18} />
            </button>
          </div>

          {/* Body */}
          <div className="p-6 space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl bg-purple-50/70 p-3 text-xs text-purple-900 dark:bg-purple-500/10 dark:text-purple-300 border border-purple-100 dark:border-purple-800/40">
              <ShieldCheck size={18} className="shrink-0 text-purple-600 mt-0.5" />
              <div>
                <p className="font-semibold">Fast2SMS RCS Integration</p>
                <p className="text-[11px] text-purple-700/90 dark:text-purple-300/80 mt-0.5">
                  Connect your verified Fast2SMS Bot to send rich cards, carousels, and action buttons. Your API key is encrypted and never exposed.
                </p>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Fast2SMS API Key *
                </label>
                <a
                  href="https://www.fast2sms.com/panel/dev-api"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  Find API Key <ExternalLink size={10} />
                </a>
              </div>
              <div className="relative">
                <input
                  type={showKey ? "text" : "password"}
                  placeholder="Paste your Fast2SMS API Key"
                  value={form.api_key}
                  onChange={(e) => setForm({ ...form, api_key: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 pr-10 text-sm font-mono text-slate-900 shadow-sm focus:border-purple-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowKey(!showKey)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    RCS Bot ID *
                  </label>
                  <a
                    href="https://www.fast2sms.com/panel/rcs/bots"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Bots list <ExternalLink size={10} />
                  </a>
                </div>
                <input
                  type="text"
                  placeholder="e.g. bot_84920"
                  value={form.bot_id}
                  onChange={(e) => setForm({ ...form, bot_id: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-purple-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Brand / Bot Name
                </label>
                <input
                  type="text"
                  placeholder="e.g. Acme Marketing Bot"
                  value={form.display_name}
                  onChange={(e) => setForm({ ...form, display_name: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-purple-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            </div>

            {/* Webhook Configuration Note */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-800/40 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  RCS Delivery & Reply Webhook
                </span>
                <button
                  type="button"
                  onClick={handleCopyWebhook}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-purple-600 hover:text-purple-700 dark:text-purple-400"
                >
                  {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                  {copied ? "Copied" : "Copy URL"}
                </button>
              </div>
              <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400 break-all bg-white dark:bg-slate-900 p-2 rounded-lg border border-slate-200 dark:border-slate-700">
                {webhookUrl}
              </p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400">
                Auto Market attempts automatic webhook registration upon connection. You can also paste this URL in your Fast2SMS Webhook / RCS panel.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50 transition dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleConnect}
                className="flex items-center gap-2 rounded-xl bg-purple-600 px-5 py-2 text-xs font-semibold text-white shadow-md hover:bg-purple-700 transition disabled:opacity-50"
              >
                {saving ? <Loader2 className="animate-spin" size={14} /> : null}
                Connect RCS Bot
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}

