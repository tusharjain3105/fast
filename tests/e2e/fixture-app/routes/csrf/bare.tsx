// The same form without its token: refused.
export default function BareForm() {
  return (
    <form method="post" action="/csrf/submit">
      <input name="name" />
      <button type="submit">Save</button>
    </form>
  );
}
