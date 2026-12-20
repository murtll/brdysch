import { useEffect, useState, type FormEvent } from "react";
import { describeApiError } from "@/api/client";
import { Button } from "@/components/Button";
import { Field, Input } from "@/components/Field";
import { useAuthStore } from "@/store/authStore";

const RESEND_COOLDOWN_SEC = 60;

interface EmailVerificationProps {
  email: string;
  onVerified: () => void;
  onChangeEmail: () => void;
}

/** Step shown after sign-up (and after a login attempt on an unconfirmed account). */
export function EmailVerification({ email, onVerified, onChangeEmail }: EmailVerificationProps) {
  const verifyEmail = useAuthStore((s) => s.verifyEmail);
  const resendVerification = useAuthStore((s) => s.resendVerification);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_SEC);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await verifyEmail(email, code.trim());
      onVerified();
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setError(null);
    setNotice(null);
    try {
      await resendVerification(email);
      setCooldown(RESEND_COOLDOWN_SEC);
      setNotice("A new code is on its way.");
    } catch (err) {
      setError(describeApiError(err));
    }
  };

  return (
    <div>
      <h1 className="text-lg font-semibold text-ink">Confirm your email</h1>
      <p className="mt-1 text-[13px] text-ink-muted">
        We sent a 6-digit code to <span className="font-medium text-ink-soft">{email}</span>. Enter it below to finish
        creating your account.
      </p>

      <form className="mt-5 flex flex-col gap-4" onSubmit={submit} noValidate>
        {error ? (
          <p role="alert" className="rounded-sm border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="rounded-sm border border-success/30 bg-success-soft px-3 py-2 text-[13px] text-success">
            {notice}
          </p>
        ) : null}

        <Field label="Confirmation code" htmlFor="verify-code">
          <Input
            id="verify-code"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="000000"
            required
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
          />
        </Field>

        <Button type="submit" variant="primary" disabled={busy || code.trim().length !== 6} className="justify-center">
          {busy ? "Checking…" : "Confirm email"}
        </Button>
      </form>

      <div className="mt-4 flex items-center justify-between gap-3 text-[13px]">
        <button
          type="button"
          className="cursor-pointer font-medium text-accent hover:underline disabled:cursor-not-allowed disabled:text-ink-faint disabled:no-underline"
          disabled={cooldown > 0}
          onClick={() => void resend()}
        >
          {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
        </button>
        <button
          type="button"
          className="cursor-pointer font-medium text-ink-muted hover:underline"
          onClick={onChangeEmail}
        >
          Use a different email
        </button>
      </div>
    </div>
  );
}
