import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { routing } from "@/i18n/routing";
import { safeNextPath } from "@/lib/auth/safe-next";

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
      // #48: the OAuth round trip now carries ?next= (see the login page's signInWithOAuth), so an
      // invited user who signs in with Google comes back to the invite instead of the dashboard.
      // `safeNextPath` is the same gate the password and sign-up readers use (#29): anything that is
      // not a same-origin app path becomes "/dashboard", so a hostile ?next= costs the visitor only
      // the redirect they asked for.
      const target = safeNextPath(searchParams.get("next"), "/dashboard");
      return NextResponse.redirect(`${origin}${withLocale(target, locale)}`);
    }
  }

  // If we get here, something went wrong
  return NextResponse.redirect(`${origin}/${locale}/login?error=auth_failed`);
}

/**
 * Prefix an app path with the active locale, which is what next-intl's client router does on the
 * client side and what this route has to do itself. `next` arrives locale-less (the invite hop is
 * "/join?id=…&token=…"), and a path that already carries the locale is left alone.
 */
function withLocale(path: string, locale: string): string {
  if (path === "/") return `/${locale}`;
  if (path === `/${locale}` || path.startsWith(`/${locale}/`)) return path;
  return `/${locale}${path}`;
}
