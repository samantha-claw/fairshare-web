import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { routing } from "@/i18n/routing";

// [API] #42: the OAuth / magic-link callback exchanges the code for a session and redirects.
//
// It deliberately does not write to `profiles`. on_auth_user_created
// (supabase/migrations/20261211220000_codify_handle_new_user_trigger.sql) inserts the profile row in
// the same transaction as the `auth.users` insert, so the row exists before this handler runs and
// before the dashboard asks for it. The insert that used to live here was the second writer #42
// named; it also sent an `email` key, and `profiles` has no email column, so on any stack built from
// these migrations it failed with PGRST204 and repaired nothing. Its username-repair update could
// never fire either: `username` is NOT NULL with a 3-to-30 CHECK, so an existing row never has an
// empty one.
export async function GET(request: Request) {
  const pathLocale = new URL(request.url).pathname.split("/")[1];
  const locale = routing.locales.includes(pathLocale as (typeof routing.locales)[number])
    ? pathLocale
    : routing.defaultLocale;
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");

  if (code) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error && data.session) {
      return NextResponse.redirect(`${origin}/${locale}/dashboard`);
    }
  }

  // If we get here, something went wrong
  return NextResponse.redirect(`${origin}/${locale}/login?error=auth_failed`);
}
