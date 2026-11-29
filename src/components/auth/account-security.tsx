"use client";

import * as React from "react";
import { KeyRound, Laptop, LogOut, MonitorSmartphone, ShieldCheck, Smartphone } from "lucide-react";
import { changePasswordAction, revokeOtherSessionsAction, revokeSessionAction, signOutEverywhereAction, staffPinAction, staffReauthAction, staffRemoveMethodAction } from "@/app/actions/account";
import { cn } from "@/lib/utils";
import { AuthField, AuthInput, type AuthState, fieldAria, FormAlert, PasswordInput, SubmitButton } from "./fields";
import { PinFields, RecoveryCodes } from "./staff-forms";

/** Sign-in & security panels shared by the customer dashboard and the admin panel. */

export interface SessionRow {
  id: string;
  current: boolean;
  device: string;
  lastSeen: string;
  started: string;
}

const card = "rounded-2xl border bg-card shadow-[0_1px_2px_rgb(15_16_20/0.04)]";
const secondary =
  "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border bg-card px-3.5 text-[0.85rem] font-semibold transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none disabled:opacity-50";

function Panel({ id, title, description, icon: Icon, children }: { id: string; title: string; description: string; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className={card}>
      <div className="flex items-start gap-3 border-b px-4 py-4 sm:px-5">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-primary" aria-hidden>
          <Icon className="size-4" />
        </span>
        <div className="min-w-0">
          <h2 id={id} className="text-[0.95rem] font-bold">
            {title}
          </h2>
          <p className="text-[0.8rem] text-muted-foreground">{description}</p>
        </div>
      </div>
      <div className="px-4 py-4 sm:px-5">{children}</div>
    </section>
  );
}

export function SessionsPanel({ kind, sessions }: { kind: "customer" | "staff"; sessions: SessionRow[] }) {
  const [state, revoke] = React.useActionState(revokeSessionAction, {} as AuthState);
  const [others, revokeOthers] = React.useActionState(revokeOtherSessionsAction, {} as AuthState);
  return (
    <Panel id="sec-sessions" title="Where you're signed in" description="Sign out anything you don't recognise." icon={MonitorSmartphone}>
      <div className="space-y-3">
        <FormAlert state={state.error || state.message ? state : others} />
        <ul className="divide-y rounded-xl border">
          {sessions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 px-3.5 py-3">
              {/mobile|iphone|android/i.test(s.device) ? <Smartphone className="size-4 shrink-0 text-muted-foreground" aria-hidden /> : <Laptop className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">
                  {s.device}
                  {s.current ? <span className="ms-2 rounded-full bg-ok-soft px-2 py-0.5 text-[0.68rem] font-bold text-ok dark:bg-ok-soft/20">This device</span> : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  Active {s.lastSeen} · signed in {s.started}
                </p>
              </div>
              {!s.current ? (
                <form action={revoke}>
                  <input type="hidden" name="kind" value={kind} />
                  <input type="hidden" name="sessionId" value={s.id} />
                  <button type="submit" className={secondary}>
                    Sign out
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          {sessions.length > 1 ? (
            <form action={revokeOthers}>
              <input type="hidden" name="kind" value={kind} />
              <button type="submit" className={secondary}>
                Sign out other sessions
              </button>
            </form>
          ) : null}
          <form action={signOutEverywhereAction}>
            <input type="hidden" name="kind" value={kind} />
            <button type="submit" className={cn(secondary, "text-destructive hover:bg-destructive/10")}>
              <LogOut className="size-3.5" aria-hidden /> Sign out everywhere
            </button>
          </form>
        </div>
      </div>
    </Panel>
  );
}

export function PasswordPanel({ kind }: { kind: "customer" | "staff" }) {
  // React resets the uncontrolled fields after each submission.
  const [state, action] = React.useActionState(changePasswordAction, {} as AuthState);
  return (
    <Panel id="sec-password" title="Password" description="Changing it signs out your other sessions." icon={KeyRound}>
      <form action={action} noValidate className="max-w-md space-y-4">
        <FormAlert state={state} />
        <input type="hidden" name="kind" value={kind} />
        <AuthField id="currentPassword" label="Current password" error={state.fieldErrors?.currentPassword}>
          <PasswordInput {...fieldAria("currentPassword", state.fieldErrors?.currentPassword)} autoComplete="current-password" required />
        </AuthField>
        <AuthField id="newPassword" label="New password" error={state.fieldErrors?.newPassword} help="At least 10 characters.">
          <PasswordInput {...fieldAria("newPassword", state.fieldErrors?.newPassword, true)} autoComplete="new-password" required minLength={10} />
        </AuthField>
        <AuthField id="confirmPassword" label="Confirm new password" error={state.fieldErrors?.confirmPassword}>
          <PasswordInput {...fieldAria("confirmPassword", state.fieldErrors?.confirmPassword)} autoComplete="new-password" required />
        </AuthField>
        <SubmitButton pendingLabel="Saving…" className="w-auto">
          Change password
        </SubmitButton>
      </form>
    </Panel>
  );
}

type Methods = { authenticator: boolean; pin: boolean };
type Mode = null | "codes" | "pin" | "remove-pin" | "remove-app";

/** Password + current second step, asked before any change here. */
function ConfirmFields({ errors, methods }: { errors?: Record<string, string>; methods: Methods }) {
  const label = methods.pin && methods.authenticator ? "Current PIN or authenticator code" : methods.pin ? "Current PIN" : "Authenticator code";
  return (
    <>
      <AuthField id="password" label="Password" error={errors?.password}>
        <PasswordInput {...fieldAria("password", errors?.password)} autoComplete="current-password" required />
      </AuthField>
      <AuthField id="code" label={label} error={errors?.code}>
        <AuthInput {...fieldAria("code", errors?.code)} type={methods.pin ? "password" : "text"} inputMode="numeric" autoComplete={methods.pin ? "off" : "one-time-code"} maxLength={7} required className="font-mono tracking-[0.3em]" />
      </AuthField>
    </>
  );
}

export function TwoStepPanel({ remaining, low, methods = { authenticator: true, pin: false } }: { remaining: number; low?: boolean; methods?: Methods }) {
  const [codesState, codesAction] = React.useActionState(staffReauthAction, {} as AuthState);
  const [pinState, pinAction] = React.useActionState(staffPinAction, {} as AuthState);
  const [removeState, removeAction] = React.useActionState(staffRemoveMethodAction, {} as AuthState);
  const [mode, setMode] = React.useState<Mode>(low ? "codes" : null);
  const both = methods.pin && methods.authenticator;
  const done = (pinState.done && pinState.message) || (removeState.done && removeState.message) || null;
  const cancel = (
    <button type="button" className={secondary + " h-11"} onClick={() => setMode(null)}>
      Cancel
    </button>
  );
  const badge = (on: boolean, label: string, Icon: typeof ShieldCheck) =>
    on ? (
      <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-ok-soft px-2.5 text-[0.72rem] font-bold text-ok dark:bg-ok-soft/20">
        <Icon className="size-3" aria-hidden /> {label}
      </span>
    ) : null;
  return (
    <Panel id="sec-mfa" title="Two-step verification" description="Required for every staff account: an authenticator app, a 5-digit PIN, or both." icon={ShieldCheck}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          {badge(methods.authenticator, "Authenticator app on", Smartphone)}
          {badge(methods.pin, "PIN on", KeyRound)}
          <span className={cn("text-muted-foreground", remaining <= 3 && "font-semibold text-soon")}>{remaining} of 10 recovery codes left</span>
        </div>
        {done && mode === null ? (
          <p role="status" className="rounded-xl bg-ok-soft px-3.5 py-2.5 text-sm font-medium text-ok dark:bg-ok-soft/20">
            {done}
          </p>
        ) : null}
        {codesState.done && Array.isArray(codesState.data?.codes) ? (
          <RecoveryCodes codes={codesState.data.codes as string[]} />
        ) : mode === "codes" ? (
          <form action={codesAction} noValidate className="max-w-md space-y-4 rounded-xl bg-muted/40 p-4">
            <p className="text-sm font-semibold">Confirm it&apos;s you to create new recovery codes</p>
            <p className="text-xs text-muted-foreground">Your old codes stop working immediately.</p>
            <FormAlert state={{ error: codesState.error }} />
            <ConfirmFields errors={codesState.fieldErrors} methods={methods} />
            <div className="flex gap-2">
              <SubmitButton pendingLabel="Checking…" className="w-auto">
                Create new codes
              </SubmitButton>
              {cancel}
            </div>
          </form>
        ) : mode === "pin" && !(pinState.done && pinState.message) ? (
          <form action={pinAction} noValidate className="max-w-md space-y-4 rounded-xl bg-muted/40 p-4">
            <p className="text-sm font-semibold">{methods.pin ? "Change your PIN" : "Set a 5-digit PIN"}</p>
            <p className="text-xs text-muted-foreground">You can then sign in and confirm sensitive actions with the PIN{methods.authenticator ? " or your authenticator app" : ""}.</p>
            <FormAlert state={{ error: pinState.error }} />
            <ConfirmFields errors={pinState.fieldErrors} methods={methods} />
            <PinFields errors={pinState.fieldErrors} />
            <div className="flex gap-2">
              <SubmitButton pendingLabel="Saving…" className="w-auto">
                Save PIN
              </SubmitButton>
              {cancel}
            </div>
          </form>
        ) : (mode === "remove-pin" || mode === "remove-app") && !(removeState.done && removeState.message) ? (
          <form action={removeAction} noValidate className="max-w-md space-y-4 rounded-xl bg-muted/40 p-4">
            <input type="hidden" name="method" value={mode === "remove-pin" ? "pin" : "authenticator"} />
            <p className="text-sm font-semibold">{mode === "remove-pin" ? "Remove your PIN" : "Remove your authenticator app"}</p>
            <p className="text-xs text-muted-foreground">You&apos;ll use your {mode === "remove-pin" ? "authenticator app" : "PIN"} from now on.</p>
            <FormAlert state={{ error: removeState.error }} />
            <ConfirmFields errors={removeState.fieldErrors} methods={methods} />
            <div className="flex gap-2">
              <SubmitButton pendingLabel="Removing…" className="w-auto">
                Remove
              </SubmitButton>
              {cancel}
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondary} onClick={() => setMode("pin")}>
              <KeyRound className="size-3.5" aria-hidden /> {methods.pin ? "Change PIN" : "Use a 5-digit PIN"}
            </button>
            {methods.authenticator ? null : (
              <a href="/admin/mfa/setup?add=authenticator" className={secondary}>
                <Smartphone className="size-3.5" aria-hidden /> Add an authenticator app
              </a>
            )}
            {both ? (
              <>
                <button type="button" className={secondary} onClick={() => setMode("remove-pin")}>
                  Remove PIN
                </button>
                <button type="button" className={secondary} onClick={() => setMode("remove-app")}>
                  Remove authenticator app
                </button>
              </>
            ) : null}
            <button type="button" className={secondary} onClick={() => setMode("codes")}>
              Generate new recovery codes
            </button>
          </div>
        )}
      </div>
    </Panel>
  );
}
