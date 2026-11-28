// Supabase Edge Function: notify-approval
// Triggered on UPDATE of public.providers when is_verified flips from false to true

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");

serve(async (req) => {
  // Only handle POST requests from Supabase Database Webhook
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const payload = await req.json();
    console.log("Received webhook payload:", JSON.stringify(payload));

    const { type, table, record, old_record } = payload;

    // Safety checks:
    // 1. Must be an UPDATE on providers table
    if (type !== "UPDATE" || table !== "providers") {
      return new Response(JSON.stringify({ message: "Ignored non-matching event" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    // 2. Must only fire when is_verified transitions from false (or null) to true
    const wasVerified = old_record?.is_verified === true;
    const isNowVerified = record?.is_verified === true;

    if (wasVerified || !isNowVerified) {
      console.log("Skipping: is_verified did not change from false to true");
      return new Response(JSON.stringify({ message: "No verification state change" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    // 3. Pro must have a valid email address
    const recipientEmail = record?.email?.trim();
    if (!recipientEmail || !recipientEmail.includes("@")) {
      console.log("Skipping: Artisan has no registered email address on file.");
      return new Response(JSON.stringify({ message: "No recipient email on file" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    // 4. Check for Resend API Key in Supabase Secrets
    if (!RESEND_API_KEY) {
      console.warn("RESEND_API_KEY is not configured in Supabase Function secrets.");
      return new Response(
        JSON.stringify({ error: "RESEND_API_KEY secret missing in Supabase Edge Functions" }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    const emailSubject = "Your Handi-pro registration has been approved";
    const emailBody =
      "Good news! Your Handi-pro registration has been approved and your profile is now live. Customers in your area can now find you, call you, and chat with you on WhatsApp. Thank you for joining Handi-pro.";

    console.log(`Sending approval email to: ${recipientEmail}`);

    // Send email using Resend API via standard fetch (no heavy external package needed)
    const resendResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "Handi-pro <onboarding@resend.dev>", // Or your verified domain email
        to: [recipientEmail],
        subject: emailSubject,
        text: emailBody,
      }),
    });

    const resendResult = await resendResponse.json();
    console.log("Resend API response:", resendResult);

    if (!resendResponse.ok) {
      console.error("Resend send failed:", resendResult);
      // Return 200 so Supabase database update is never blocked or rolled back
      return new Response(
        JSON.stringify({ warning: "Email sending failed", details: resendResult }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ success: true, message: "Approval email sent successfully", data: resendResult }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Webhook processing error:", error.message);
    // Never block database updates
    return new Response(JSON.stringify({ error: error.message }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
});
