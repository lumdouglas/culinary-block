"use server";

// Server actions for the public catering-permit assistant (/apply/catering-permit).
//
// Applicants are anonymous (no Supabase login), so RLS cannot scope rows to
// them. Instead each application is a `permit_chat_sessions` row keyed by a
// random UUID that only the applicant holds (in their browser and in the
// resume link we email them) — like a magic link. All DB access goes through
// the service-role client here on the server, always filtered by that UUID.
// Nothing outside the assistant reads this table, so there is no cached page
// to revalidatePath().

import { randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { render } from "@react-email/render";
import nodemailer from "nodemailer";
import AdminPermitNotification from "@/components/emails/AdminPermitNotification";
import UserPermitFeedback from "@/components/emails/UserPermitFeedback";
import PermitResumeLink from "@/components/emails/PermitResumeLink";
import {
  permitChatMessagesSchema,
  permitIntakeSchema,
  permitLanguageSchema,
  permitSessionIdSchema,
  sanitizePermitMessages,
  type CateringPermitData,
  type PermitChatMessage,
  type PermitIntakeFormValues,
  type PermitLanguageCode,
  type PermitSession,
} from "@/lib/catering-permit";
import { createAdminClient } from "@/utils/supabase/admin";

const TABLE = "permit_chat_sessions";
const ADMIN_EMAIL = process.env.GMAIL_USER || "culinaryblockkitchen@gmail.com";
// Server actions accept up to 1 MB; stay safely under it.
const MAX_MESSAGES_JSON_BYTES = 900_000;

type PermitSessionRow = {
  id: string;
  business_name: string;
  owner_name: string;
  email: string;
  phone: string;
  language: string;
  messages: unknown;
  updated_at: string;
};

export type ResumablePermitSession = {
  session: PermitSession;
  messages: PermitChatMessage[];
  language: PermitLanguageCode;
  updatedAt: string;
};

// ─── helpers ─────────────────────────────────────────────────────────────────

function mailer() {
  return nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: process.env.GMAIL_USER,
      pass: process.env.GMAIL_APP_PASSWORD,
    },
  });
}

const FROM_ADDRESS = `"Culinary Block AI" <${ADMIN_EMAIL}>`;

async function siteUrl(): Promise<string> {
  const fromEnv = process.env.NEXT_PUBLIC_SITE_URL;
  if (fromEnv) return fromEnv.replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "localhost:3000";
  const proto = h.get("x-forwarded-proto") || (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

function resumeUrlFor(base: string, sessionId: string): string {
  return `${base}/apply/catering-permit?resume=${sessionId}`;
}

// Basic abuse guard for the resume email (in-memory, per server instance).
const RESUME_EMAIL_WINDOW_MS = 60 * 60 * 1000;
const RESUME_EMAIL_MAX = 5;
const resumeEmailsBySession = new Map<string, number[]>();
function resumeEmailAllowed(sessionId: string): boolean {
  const now = Date.now();
  const recent = (resumeEmailsBySession.get(sessionId) ?? []).filter((t) => now - t < RESUME_EMAIL_WINDOW_MS);
  if (recent.length >= RESUME_EMAIL_MAX) return false;
  recent.push(now);
  resumeEmailsBySession.set(sessionId, recent);
  return true;
}

async function sendAdminNotification(
  session: Pick<PermitSession, "businessName" | "ownerName" | "email" | "phone">,
  language: string,
  missingFields: string[],
  totalFieldsCount: number
) {
  const html = await render(
    AdminPermitNotification({
      businessName: session.businessName,
      ownerName: session.ownerName,
      email: session.email,
      phone: session.phone,
      language,
      completedFieldsCount: Math.max(0, totalFieldsCount - missingFields.length),
      totalFieldsCount,
      missingFields,
    })
  );
  await mailer().sendMail({
    from: FROM_ADDRESS,
    to: ADMIN_EMAIL,
    subject: `AI Permit Session: ${session.businessName}`,
    html,
  });
}

// ─── actions ─────────────────────────────────────────────────────────────────

/**
 * Create the saved application as soon as the intake form is submitted, so a
 * resume link works even before the first chat message.
 * Never blocks the applicant: on failure they continue with a local-only id.
 */
export async function startPermitSession(
  values: PermitIntakeFormValues,
  language: PermitLanguageCode
): Promise<{ sessionId: string; savedToCloud: boolean }> {
  const parsed = permitIntakeSchema.safeParse(values);
  const sessionId = randomUUID();
  if (!parsed.success) return { sessionId, savedToCloud: false };

  try {
    const { error } = await createAdminClient()
      .from(TABLE)
      .insert({
        id: sessionId,
        business_name: parsed.data.businessName,
        owner_name: parsed.data.ownerName,
        email: parsed.data.email,
        phone: parsed.data.phone,
        language: permitLanguageSchema.catch("en").parse(language),
        messages: [],
      });
    if (error) {
      console.error("startPermitSession insert failed:", error);
      return { sessionId, savedToCloud: false };
    }
    return { sessionId, savedToCloud: true };
  } catch (err) {
    console.error("startPermitSession error:", err);
    return { sessionId, savedToCloud: false };
  }
}

/**
 * "Save my progress": store the latest conversation and email the applicant a
 * link that reopens it on any device.
 */
export async function savePermitProgress(input: {
  session: PermitSession;
  messages: PermitChatMessage[];
  language: PermitLanguageCode;
  missingFields: string[];
  totalFieldsCount: number;
}): Promise<
  | { ok: true; resumeUrl: string; emailed: boolean }
  | { ok: false; error: string }
> {
  const idCheck = permitSessionIdSchema.safeParse(input.session?.sessionId);
  const intake = permitIntakeSchema.safeParse({ ...input.session, consent: true });
  if (!idCheck.success || !intake.success) {
    return { ok: false, error: "This application is missing contact details. Please start over." };
  }
  const sessionId = idCheck.data;
  const language = permitLanguageSchema.catch("en").parse(input.language);

  const messagesCheck = permitChatMessagesSchema.safeParse(input.messages ?? []);
  if (!messagesCheck.success) {
    return { ok: false, error: "Could not read the conversation to save it." };
  }
  const messages = sanitizePermitMessages(messagesCheck.data as PermitChatMessage[]);
  if (JSON.stringify(messages).length > MAX_MESSAGES_JSON_BYTES) {
    return { ok: false, error: "This conversation is too long to save. Please contact Culinary Block." };
  }

  try {
    const { error } = await createAdminClient()
      .from(TABLE)
      .upsert(
        {
          id: sessionId,
          business_name: intake.data.businessName,
          owner_name: intake.data.ownerName,
          email: intake.data.email,
          phone: intake.data.phone,
          language,
          messages,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" }
      );
    if (error) {
      console.error("savePermitProgress upsert failed:", error);
      return { ok: false, error: "We couldn't save to our server right now. Your progress is still saved on this device — please try again in a minute." };
    }
  } catch (err) {
    console.error("savePermitProgress error:", err);
    return { ok: false, error: "We couldn't save to our server right now. Your progress is still saved on this device — please try again in a minute." };
  }

  const resumeUrl = resumeUrlFor(await siteUrl(), sessionId);

  let emailed = false;
  if (resumeEmailAllowed(sessionId)) {
    try {
      const html = await render(
        PermitResumeLink({
          ownerName: intake.data.ownerName,
          businessName: intake.data.businessName,
          resumeUrl,
        })
      );
      await mailer().sendMail({
        from: FROM_ADDRESS,
        to: intake.data.email,
        replyTo: ADMIN_EMAIL,
        subject: "Your catering permit application is saved",
        html,
      });
      emailed = true;
      // Keep the team in the loop, as the old "Save progress" button did.
      await sendAdminNotification(intake.data, language, input.missingFields ?? [], input.totalFieldsCount ?? 0);
    } catch (err) {
      console.error("savePermitProgress email failed:", err);
    }
  }

  return { ok: true, resumeUrl, emailed };
}

/** Load a saved application from its resume link. Returns null if not found. */
export async function loadPermitSession(sessionId: string): Promise<ResumablePermitSession | null> {
  const idCheck = permitSessionIdSchema.safeParse(sessionId);
  if (!idCheck.success) return null;

  try {
    const { data, error } = await createAdminClient()
      .from(TABLE)
      .select("id, business_name, owner_name, email, phone, language, messages, updated_at")
      .eq("id", idCheck.data)
      .maybeSingle<PermitSessionRow>();
    if (error || !data) {
      if (error) console.error("loadPermitSession failed:", error);
      return null;
    }

    const parsedMessages = permitChatMessagesSchema.safeParse(data.messages ?? []);
    return {
      session: {
        sessionId: data.id,
        businessName: data.business_name,
        ownerName: data.owner_name,
        email: data.email,
        phone: data.phone,
        consent: true,
      },
      messages: parsedMessages.success
        ? sanitizePermitMessages(parsedMessages.data as PermitChatMessage[])
        : [],
      language: permitLanguageSchema.catch("en").parse(data.language),
      updatedAt: data.updated_at,
    };
  } catch (err) {
    console.error("loadPermitSession error:", err);
    return null;
  }
}

/**
 * Sent when the applicant downloads the PDF: notify the team and ask the
 * applicant for feedback.
 */
export async function notifyPermitSession(
  sessionData: {
    sessionId: string;
    businessName: string;
    ownerName: string;
    email: string;
    phone: string;
    language?: string;
  },
  permitData: CateringPermitData,
  missingFields: string[],
  totalFieldsCount: number
) {
  try {
    await sendAdminNotification(sessionData, sessionData.language || "en", missingFields, totalFieldsCount);

    if (sessionData.email) {
      const userHtml = await render(UserPermitFeedback({ ownerName: sessionData.ownerName }));
      await mailer().sendMail({
        from: FROM_ADDRESS,
        to: sessionData.email,
        replyTo: ADMIN_EMAIL,
        subject: "How was your Culinary Block AI Assistant experience?",
        html: userHtml,
      });
    }

    return { success: true };
  } catch (error) {
    console.error("Failed to send AI permit notification emails:", error);
    // Never block the applicant from downloading the PDF if emails fail.
    return { success: false, error: "Email delivery failed" };
  }
}
