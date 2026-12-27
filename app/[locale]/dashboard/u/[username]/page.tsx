import { StrangerProfile } from "./_components/stranger-profile";

// #193: a username-keyed stranger view. The read is the RPC in `use-stranger-profile`, not `profiles`.
//
// `noindex` because the route answers "does this username exist" for anyone signed in, and that answer
// does not belong in a search index.
export const metadata = {
  robots: { index: false, follow: false },
};

export default async function StrangerProfilePage({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  // A malformed percent sequence throws `URIError` and would give a crafted URL an error page instead of
  // the view every other unresolvable name gets. The raw segment is used then, which resolves to the same
  // not-found state.
  let decoded = username;
  try {
    decoded = decodeURIComponent(username);
  } catch {
    decoded = username;
  }
  return (
    <div className="px-4 py-6 sm:px-6">
      <StrangerProfile username={decoded} />
    </div>
  );
}
