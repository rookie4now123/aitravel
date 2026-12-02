import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  addUserMemory,
  clearUserMemories,
  deleteUserMemory,
  listUserMemories,
} from "../../services/api";
import type {
  GuestMemoryItem,
  MemoryCategory,
  UserMemoryItem,
} from "../../types";

const CATEGORY_STYLES: Record<string, string> = {
  dietary: "bg-[var(--miro-coral-light)] text-[var(--miro-coral-dark)]",
  style: "bg-[var(--miro-surface-featured)] text-[var(--miro-blue)]",
  preference: "bg-[var(--miro-teal-light)] text-[var(--miro-moss-dark)]",
  budget: "bg-[var(--miro-orange-light)] text-[var(--miro-orange-dark)]",
  episodic: "bg-[var(--miro-surface-yellow)] text-[var(--miro-yellow-dark)]",
};

type Props = {
  active: boolean;
  activeUserId: string | null;
  guestMemories: GuestMemoryItem[];
  onSwitchAccount: (userId: string | null) => void;
  onUpdateGuestMemories: (items: GuestMemoryItem[]) => void;
  onMemberMemoryCountChange: (count: number) => void;
};

export default function AccountMemoryPanel({
  active,
  activeUserId,
  guestMemories,
  onSwitchAccount,
  onUpdateGuestMemories,
  onMemberMemoryCountChange,
}: Props) {
  const [accountDraft, setAccountDraft] = useState(activeUserId || "");
  const [memberMemories, setMemberMemories] = useState<UserMemoryItem[]>([]);
  const [memLoading, setMemLoading] = useState(false);
  const [newCategory, setNewCategory] = useState<MemoryCategory>("preference");
  const [newContent, setNewContent] = useState("");
  const [savingMem, setSavingMem] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    setAccountDraft(activeUserId || "");
    setConfirmClear(false);
  }, [activeUserId]);

  async function loadMemberMemories(userId: string) {
    setMemLoading(true);
    try {
      const resp = await listUserMemories(userId);
      setMemberMemories(resp.items);
      onMemberMemoryCountChange(resp.total);
    } catch (error) {
      console.error(error);
      toast.error("Failed to load user memories from backend.");
    } finally {
      setMemLoading(false);
    }
  }

  useEffect(() => {
    if (active && activeUserId) {
      void loadMemberMemories(activeUserId);
    }
  }, [active, activeUserId]);

  async function handleAddMemory() {
    const trimmed = newContent.trim();
    if (trimmed.length < 2) {
      toast.warning("Enter at least 2 characters for a preference.");
      return;
    }

    if (!activeUserId) {
      if (guestMemories.length >= 15) {
        toast.warning("Visitor browser memory is capped at 15 preferences.");
        return;
      }
      const next: GuestMemoryItem[] = [
        {
          id: `guest_${Date.now()}`,
          category: newCategory,
          content: trimmed.slice(0, 300),
        },
        ...guestMemories,
      ];
      onUpdateGuestMemories(next);
      setNewContent("");
      toast.success(
        "Saved to browser localStorage (Visitor Mode — never written to DB)."
      );
      return;
    }

    setSavingMem(true);
    try {
      await addUserMemory(activeUserId, {
        category: newCategory,
        content: trimmed,
      });
      setNewContent("");
      await loadMemberMemories(activeUserId);
      toast.success(`Saved memory to account "${activeUserId}".`);
    } catch (error) {
      console.error(error);
      toast.error("Failed to save memory.");
    } finally {
      setSavingMem(false);
    }
  }

  async function handleDeleteMemory(memoryId: string) {
    if (!activeUserId) {
      onUpdateGuestMemories(guestMemories.filter((m) => m.id !== memoryId));
      return;
    }
    try {
      await deleteUserMemory(activeUserId, memoryId);
      const next = memberMemories.filter((m) => m.memory_id !== memoryId);
      setMemberMemories(next);
      onMemberMemoryCountChange(next.length);
    } catch (error) {
      console.error(error);
      toast.error("Failed to delete memory.");
    }
  }

  async function handleClearAll() {
    if (!activeUserId) {
      onUpdateGuestMemories([]);
      setConfirmClear(false);
      toast.success("Cleared browser guest memories.");
      return;
    }
    try {
      await clearUserMemories(activeUserId);
      setMemberMemories([]);
      onMemberMemoryCountChange(0);
      setConfirmClear(false);
      toast.success(`Cleared all saved memories for "${activeUserId}".`);
    } catch (error) {
      console.error(error);
      toast.error("Failed to clear memories.");
    }
  }

  const hasMemories = activeUserId
    ? memberMemories.length > 0
    : guestMemories.length > 0;

  return (
    <div className="space-y-6">
      {/* Account Identity & Storage Mode Switcher */}
      <Card className="border-[var(--miro-hairline)]">
        <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
          <CardTitle className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {activeUserId
                ? `Member Profile: ${activeUserId}`
                : "Visitor / Guest Mode"}
            </span>
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                activeUserId
                  ? "bg-[var(--miro-surface-featured)] text-[var(--miro-blue)]"
                  : "bg-[var(--miro-teal-light)] text-[var(--miro-moss-dark)]"
              }`}
            >
              {activeUserId
                ? "Signed-In Member · DB Persisted"
                : "Browser-Local Only · 0 DB Writes"}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3 pt-5">
          <div className="flex items-center gap-2.5 flex-1 min-w-[240px]">
            <Input
              value={accountDraft}
              onChange={(e) => setAccountDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  const cleaned = accountDraft.trim();
                  if (!cleaned) {
                    toast.warning("Enter a member ID to sign in.");
                    return;
                  }
                  onSwitchAccount(cleaned);
                  toast.success(`Switched to member account "${cleaned}".`);
                }
              }}
              placeholder="Enter your member ID (e.g., alex)"
            />
            <Button
              type="button"
              onClick={() => {
                const cleaned = accountDraft.trim();
                if (!cleaned) {
                  toast.warning(
                    "Enter a user ID to sign in, or continue in Visitor Mode."
                  );
                  return;
                }
                onSwitchAccount(cleaned);
                toast.success(`Switched to member account "${cleaned}".`);
              }}
            >
              Use Member ID
            </Button>
          </div>
          {activeUserId && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onSwitchAccount(null);
                toast.success(
                  "Switched to Visitor Mode (browser localStorage only)."
                );
              }}
            >
              Switch to Visitor Mode
            </Button>
          )}
        </CardContent>
      </Card>

      {/* Long-Term Preferences / Guest Memories */}
      <Card className="border-[var(--miro-hairline)]">
        <CardHeader className="border-b border-[var(--miro-hairline-soft)] pb-4">
          <CardTitle className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {activeUserId
                ? `Travel Preferences (${activeUserId})`
                : "Visitor Preferences (Browser-Local)"}
            </span>
            {hasMemories && (
              <div className="flex items-center gap-1.5">
                {confirmClear ? (
                  <>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      onClick={handleClearAll}
                    >
                      Confirm Clear
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setConfirmClear(false)}
                    >
                      Cancel
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmClear(true)}
                  >
                    Clear All
                  </Button>
                )}
              </div>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 pt-5">
          <p className="text-xs text-[var(--miro-slate)]">
            {activeUserId
              ? "Durable preferences recalled across trips. Dietary preferences are always prioritized."
              : "Browsing as Guest: up to 15 preferences are saved strictly in your browser and sent transiently without database writes."}
          </p>

          {activeUserId ? (
            memLoading ? (
              <div className="py-4 text-sm text-[var(--miro-slate)]">
                Loading saved memories...
              </div>
            ) : memberMemories.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--miro-hairline-strong)] bg-[var(--miro-surface-soft)] p-5 text-sm text-[var(--miro-slate)]">
                No preferences stored yet for {activeUserId}. Add preferences
                below or generate a trip with the AI Agent.
              </div>
            ) : (
              <div className="space-y-2">
                {memberMemories.map((m) => (
                  <div
                    key={m.memory_id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)] px-3.5 py-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                          CATEGORY_STYLES[m.category] || CATEGORY_STYLES.budget
                        }`}
                      >
                        {m.category}
                      </span>
                      <span className="text-sm text-[var(--miro-ink)] break-words">
                        {m.content}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleDeleteMemory(m.memory_id)}
                    >
                      ✕
                    </Button>
                  </div>
                ))}
              </div>
            )
          ) : guestMemories.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--miro-hairline-strong)] bg-[var(--miro-surface-soft)] p-5 text-sm text-[var(--miro-slate)]">
              No browser-local guest preferences saved yet. Add preferences
              below to personalize trips without signing in.
            </div>
          ) : (
            <div className="space-y-2">
              {guestMemories.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)] px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                        CATEGORY_STYLES[m.category] || CATEGORY_STYLES.budget
                      }`}
                    >
                      {m.category}
                    </span>
                    <span className="text-sm text-[var(--miro-ink)] break-words">
                      {m.content}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleDeleteMemory(m.id)}
                  >
                    ✕
                  </Button>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2.5 pt-2">
            <div className="w-40">
              <Select
                value={newCategory}
                onValueChange={(val) => setNewCategory(val as MemoryCategory)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="dietary">Dietary</SelectItem>
                  <SelectItem value="style">Style</SelectItem>
                  <SelectItem value="preference">Preference</SelectItem>
                  <SelectItem value="budget">Budget</SelectItem>
                  {activeUserId && (
                    <SelectItem value="episodic">Episodic</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <Input
              className="flex-1 min-w-[220px]"
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleAddMemory();
                }
              }}
              placeholder="e.g., Vegetarian, boutique hotels near Old Town, avoid early flights..."
            />
            <Button
              type="button"
              disabled={savingMem}
              onClick={handleAddMemory}
            >
              {savingMem ? "Saving..." : "+ Add Preference"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
