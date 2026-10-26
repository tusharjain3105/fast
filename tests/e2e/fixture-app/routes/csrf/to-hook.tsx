// A form without a token, posting to a route that opts out of the check.
export default function ToHook() {
  return (
    <form method="post" action="/csrf/hook">
      <input name="name" />
      <button type="submit">Send</button>
    </form>
  );
}
