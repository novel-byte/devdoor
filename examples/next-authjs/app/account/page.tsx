import { redirect } from "next/navigation";
import { auth } from "../../auth";

export const dynamic = "force-dynamic";

// A mock signed-in page for the before-and-after demo (see DEMO.md).
// It has one planted bug: prices come back as strings, so the total
// is glued together instead of added up.
const order = {
  id: "A-1042",
  items: [{ name: "Notebook", price: "1200" }],
  shipping: "80",
};

export default async function Account() {
  const session = await auth();
  if (!session?.user) redirect("/");
  const subtotal = order.items[0].price;
  const total = subtotal + order.shipping; // the planted bug
  return (
    <main>
      <h1>Your account</h1>
      <p data-testid="who">Signed in as {session.user.email}</p>
      <h2>Order {order.id}</h2>
      <ul>
        <li>Notebook: ETB {subtotal}</li>
        <li>Shipping: ETB {order.shipping}</li>
      </ul>
      <p data-testid="total">Total: ETB {total}</p>
    </main>
  );
}
