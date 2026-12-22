import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Camera, Moon, Sun, Trash2 } from "lucide-react";
import { describeApiError } from "@/api/client";
import {
  changePassword,
  confirmEmailChange,
  deleteAccount,
  removeAvatar,
  requestEmailChange,
  updateAccountName,
  updateAccountTheme,
  uploadAvatar,
} from "@/api/account";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Field, Input } from "@/components/Field";
import { Modal } from "@/components/Modal";
import { useAuthStore } from "@/store/authStore";
import { useThemeStore } from "@/store/themeStore";

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-md border border-line bg-surface p-5 shadow-xs">
      <h2 className="text-[14px] font-semibold text-ink">{title}</h2>
      {description ? <p className="mt-0.5 text-[12px] text-ink-muted">{description}</p> : null}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function AccountPage() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const theme = useThemeStore((s) => s.theme);

  const [name, setName] = useState(user?.name ?? "");
  const [nameBusy, setNameBusy] = useState(false);
  const [nameNotice, setNameNotice] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  const [newEmail, setNewEmail] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailSentTo, setEmailSentTo] = useState<string | null>(null);
  const [emailCode, setEmailCode] = useState("");
  const [emailConfirmBusy, setEmailConfirmBusy] = useState(false);
  const [emailNotice, setEmailNotice] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  if (!user) return null;

  const chooseTheme = async (next: "light" | "dark") => {
    if (next === theme) return;
    const previous = useThemeStore.getState().theme;
    useThemeStore.getState().setTheme(next);
    try {
      setUser(await updateAccountTheme(next));
    } catch (err) {
      useThemeStore.getState().setTheme(previous);
      setNameError(describeApiError(err));
    }
  };

  const saveName = async (event: FormEvent) => {
    event.preventDefault();
    setNameBusy(true);
    setNameError(null);
    setNameNotice(null);
    try {
      const updated = await updateAccountName(name);
      setUser(updated);
      setName(updated.name);
      setNameNotice("Name updated.");
    } catch (err) {
      setNameError(describeApiError(err));
    } finally {
      setNameBusy(false);
    }
  };

  const onAvatarPicked = async (file: File | undefined) => {
    if (!file) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      setUser(await uploadAvatar(file));
    } catch (err) {
      setAvatarError(describeApiError(err));
    } finally {
      setAvatarBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const clearAvatar = async () => {
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      setUser(await removeAvatar());
    } catch (err) {
      setAvatarError(describeApiError(err));
    } finally {
      setAvatarBusy(false);
    }
  };

  const askEmailChange = async (event: FormEvent) => {
    event.preventDefault();
    setEmailBusy(true);
    setEmailError(null);
    setEmailNotice(null);
    try {
      const email = await requestEmailChange(newEmail);
      setEmailSentTo(email);
      setEmailCode("");
    } catch (err) {
      setEmailError(describeApiError(err));
    } finally {
      setEmailBusy(false);
    }
  };

  const confirmEmail = async (event: FormEvent) => {
    event.preventDefault();
    setEmailConfirmBusy(true);
    setEmailError(null);
    try {
      const updated = await confirmEmailChange(emailCode.trim());
      setUser(updated);
      setEmailSentTo(null);
      setNewEmail("");
      setEmailNotice("Email updated.");
    } catch (err) {
      setEmailError(describeApiError(err));
    } finally {
      setEmailConfirmBusy(false);
    }
  };

  const savePassword = async (event: FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    setPasswordNotice(null);
    if (newPassword !== confirmPassword) {
      setPasswordError("New passwords do not match.");
      return;
    }
    setPasswordBusy(true);
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordNotice("Password updated. Other devices were signed out.");
    } catch (err) {
      setPasswordError(describeApiError(err));
    } finally {
      setPasswordBusy(false);
    }
  };

  const removeAccount = async () => {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteAccount();
      await logout().catch(() => undefined);
      navigate("/login", { replace: true });
    } catch (err) {
      setDeleteError(describeApiError(err));
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <main className="min-h-full bg-surface-sunken pb-12">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-14 w-full max-w-2xl items-center gap-3 px-5">
          <Link
            to="/boards"
            aria-label="Back to boards"
            className="flex h-8 w-8 items-center justify-center rounded-sm text-ink-soft hover:bg-surface-muted"
          >
            <ArrowLeft size={16} />
          </Link>
          <h1 className="text-[15px] font-semibold text-ink">Account settings</h1>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-5 py-6">
        <Section title="Profile" description="How you appear on boards and in the participant list.">
          <div className="flex items-center gap-4">
            <Avatar name={user.name} src={user.avatarUrl} colorKey={user.id} size="md" className="h-16 w-16 text-lg" />
            <div className="flex flex-col gap-2">
              <div className="flex gap-2">
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/webp"
                  className="hidden"
                  onChange={(event) => void onAvatarPicked(event.target.files?.[0])}
                />
                <Button
                  size="sm"
                  icon={<Camera size={14} />}
                  disabled={avatarBusy}
                  onClick={() => fileRef.current?.click()}
                >
                  {avatarBusy ? "Uploading…" : "Change avatar"}
                </Button>
                {user.avatarUrl ? (
                  <Button size="sm" variant="ghost" disabled={avatarBusy} onClick={() => void clearAvatar()}>
                    Remove
                  </Button>
                ) : null}
              </div>
              <p className="text-[12px] text-ink-muted">PNG, JPEG, GIF or WebP, up to 5 MB.</p>
              {avatarError ? (
                <p role="alert" className="text-[12px] text-danger">
                  {avatarError}
                </p>
              ) : null}
            </div>
          </div>

          <form className="mt-5 flex items-end gap-3" onSubmit={saveName}>
            <Field label="Name" htmlFor="account-name" className="flex-1" error={nameError}>
              <Input
                id="account-name"
                value={name}
                maxLength={60}
                required
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Button type="submit" variant="primary" disabled={nameBusy || name.trim().length === 0}>
              {nameBusy ? "Saving…" : "Save name"}
            </Button>
          </form>
          {nameNotice ? <p className="mt-2 text-[12px] text-success">{nameNotice}</p> : null}
        </Section>

        <Section title="Appearance" description="Light or dark interface on every device you sign in from.">
          <div className="flex gap-2">
            <Button
              size="sm"
              icon={<Sun size={14} />}
              variant={theme === "light" ? "primary" : "secondary"}
              onClick={() => void chooseTheme("light")}
            >
              Light
            </Button>
            <Button
              size="sm"
              icon={<Moon size={14} />}
              variant={theme === "dark" ? "primary" : "secondary"}
              onClick={() => void chooseTheme("dark")}
            >
              Dark
            </Button>
          </div>
        </Section>

        <Section title="Email" description="Changing the address requires a code sent to the new inbox.">
          <p className="text-[13px] text-ink-soft">
            Current email: <span className="font-medium text-ink">{user.email}</span>
          </p>

          {emailSentTo === null ? (
            <form className="mt-4 flex items-end gap-3" onSubmit={askEmailChange}>
              <Field label="New email" htmlFor="account-email" className="flex-1" error={emailError}>
                <Input
                  id="account-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={newEmail}
                  onChange={(event) => setNewEmail(event.target.value)}
                />
              </Field>
              <Button type="submit" variant="primary" disabled={emailBusy || newEmail.trim().length === 0}>
                {emailBusy ? "Sending…" : "Send code"}
              </Button>
            </form>
          ) : (
            <form className="mt-4 flex flex-col gap-3" onSubmit={confirmEmail}>
              <p className="text-[13px] text-ink-muted">
                We sent a 6-digit code to <span className="font-medium text-ink-soft">{emailSentTo}</span>.
              </p>
              <div className="flex items-end gap-3">
                <Field label="Confirmation code" htmlFor="account-email-code" className="flex-1" error={emailError}>
                  <Input
                    id="account-email-code"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="000000"
                    required
                    value={emailCode}
                    onChange={(event) => setEmailCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  />
                </Field>
                <Button type="submit" variant="primary" disabled={emailConfirmBusy || emailCode.length !== 6}>
                  {emailConfirmBusy ? "Checking…" : "Confirm"}
                </Button>
              </div>
              <button
                type="button"
                className="self-start cursor-pointer text-[12px] font-medium text-ink-muted hover:underline"
                onClick={() => {
                  setEmailSentTo(null);
                  setEmailError(null);
                }}
              >
                Cancel
              </button>
            </form>
          )}
          {emailNotice ? <p className="mt-2 text-[12px] text-success">{emailNotice}</p> : null}
        </Section>

        <Section title="Password" description="You stay signed in here; other devices are signed out.">
          <form className="flex flex-col gap-3" onSubmit={savePassword}>
            <Field label="Current password" htmlFor="account-current-password">
              <Input
                id="account-current-password"
                type="password"
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="New password" htmlFor="account-new-password" hint="At least 8 characters.">
                <Input
                  id="account-new-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                />
              </Field>
              <Field label="Confirm new password" htmlFor="account-confirm-password" error={passwordError}>
                <Input
                  id="account-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                />
              </Field>
            </div>
            <div>
              <Button
                type="submit"
                variant="primary"
                disabled={passwordBusy || currentPassword.length === 0 || newPassword.length === 0}
              >
                {passwordBusy ? "Saving…" : "Change password"}
              </Button>
            </div>
          </form>
          {passwordNotice ? <p className="mt-2 text-[12px] text-success">{passwordNotice}</p> : null}
        </Section>

        <Section title="Delete account" description="Boards you own are deleted with their files. This cannot be undone.">
          <Button
            variant="danger"
            icon={<Trash2 size={14} />}
            onClick={() => {
              setDeleteConfirm("");
              setDeleteError(null);
              setDeleteOpen(true);
            }}
          >
            Delete account
          </Button>
        </Section>
      </div>

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete account"
        description="Owned boards and uploaded files are removed. Type DELETE to confirm."
        width="sm"
        footer={
          <>
            <Button onClick={() => setDeleteOpen(false)}>Cancel</Button>
            <Button
              variant="danger"
              disabled={deleteBusy || deleteConfirm !== "DELETE"}
              onClick={() => void removeAccount()}
            >
              {deleteBusy ? "Deleting…" : "Delete account"}
            </Button>
          </>
        }
      >
        <Field label="Type DELETE to confirm" htmlFor="delete-confirm" error={deleteError}>
          <Input
            id="delete-confirm"
            value={deleteConfirm}
            autoComplete="off"
            onChange={(event) => setDeleteConfirm(event.target.value)}
          />
        </Field>
      </Modal>
    </main>
  );
}
