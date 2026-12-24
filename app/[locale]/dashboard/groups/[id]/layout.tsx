import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { pageMetadata } from "@/lib/page-metadata";

export function generateMetadata({ params }: { params: { locale: string } }): Promise<Metadata> {
  return pageMetadata(params.locale, "group");
}

// #460 — the existence check belongs to the server, and this is the server component above the page.
//
// Measured, and not what this comment used to claim: the status is still 200. The boundary renders
// and the card is in the payload, but the shell has already gone out by the time this read resolves,
// so `notFound()` here cannot set the status. The card half is real - the reader lands on #160's card
// with the way back to their groups - and the status half is open.
//
// This segment's generateMetadata was the first suspect and is cleared: a probe removed it from the
// segment entirely and the miss still answered 200. That probe branch was deleted after the
// measurement, so there is nothing to go and read - the result is the point, not a branch. A bare
// Next 14.2.35 app of the same shape answers 404, so the difference is somewhere in this tree and
// has not been named.
//
// The page is a client component: it renders a spinner while `useGroupData` runs and draws a card in
// the browser when the group is not there, so every id - a typo, a deleted group, a group the
// visitor is not in - answered 200. Nothing in `app/` called `notFound()`, so nothing on the server
// ever decided whether the group exists.
//
// Which client: the request-scoped server client from lib/supabase/server.ts, built from the anon
// key and the caller's cookies, so this read runs as the signed-in user under RLS. `groups_select`
// permits `owner_id = auth.uid() OR was_member_of(id, auth.uid())`, which is the point - a group the
// user cannot see returns no row and therefore does not exist for them. A service-role client here
// would answer "exists" for somebody else's group and turn a 404 into a leak.
//
// A read failure is not an absence: a PostgREST error is rethrown so it answers as an error rather
// than claiming the group is gone. Malformed ids never reach here - middleware settles their shape
// before the route renders (see lib/group-404.ts) - so the error path is an outage, not a bad URL.
export default async function GroupLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: { id: string };
}) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("groups")
    .select("id")
    .eq("id", params.id)
    .maybeSingle();

  if (error) throw error;
  if (!data) notFound();

  return children;
}
