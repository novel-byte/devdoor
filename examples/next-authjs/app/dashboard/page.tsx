import { redirect } from "next/navigation";
import { auth } from "../../auth";

export const dynamic = "force-dynamic";

export default async function Dashboard() {
  const session = await auth();
  if (!session?.user) redirect("/");
  return (
    <main>
      <h1>Dashboard</h1>
      <p data-testid="who">Signed in as {session.user.email}</p>
    </main>
  );
}
