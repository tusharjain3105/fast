import { _setSSR, bind, form } from "@pulse/core";

export function runFormPrimitiveDemo(): void {
  _setSSR(false);

  // -----------------------------------------------------------------------
  // 1. Basic form initialization
  // -----------------------------------------------------------------------
  const login = form({
    fields: {
      email: {
        value: "",
        validate: (v) => (v.includes("@") ? null : "Invalid email"),
        validateOn: "blur+change",
      },
      password: {
        value: "",
        validate: (v) => (v.length >= 8 ? null : "Min 8 characters"),
        validateOn: "blur+change",
      },
    },
    onSubmit: async (values) => {
      console.assert(typeof values.email === "string", "[form] onSubmit — email is string");
      console.assert(typeof values.password === "string", "[form] onSubmit — password is string");
    },
  });

  console.assert(login.email.value === "", "[form] email initial value");
  console.assert(login.email.error === null, "[form] email initial error null");
  console.assert(login.email.touched === false, "[form] email initial touched false");
  console.assert(login.email.dirty === false, "[form] email initial dirty false");
  console.assert(login.valid === true, "[form] valid true initially (no validators have run)");
  console.assert(login.submitting === false, "[form] submitting false initially");
  console.log("[form] initialization OK");

  // -----------------------------------------------------------------------
  // 2. Dirty tracking
  // -----------------------------------------------------------------------
  login.email.value = "test@example.com";
  console.assert(login.email.dirty === true, "[form] dirty becomes true after value change");
  login.email.value = "";
  console.assert(login.email.dirty === false, "[form] dirty reverts when value restored");
  console.log("[form] dirty tracking OK");

  // -----------------------------------------------------------------------
  // 3. Validation — blur+change mode
  // -----------------------------------------------------------------------
  login.email.touched = true; // simulate blur with empty value
  console.assert(login.email.error === "Invalid email", "[form] blur triggers validation");

  login.email.value = "valid@test.com";
  console.assert(login.email.error === null, "[form] change after blur clears error");

  login.email.value = "invalid";
  console.assert(login.email.error === "Invalid email", "[form] change after blur re-validates");
  console.log("[form] blur+change validation OK");

  // -----------------------------------------------------------------------
  // 4. form.valid derived state
  // -----------------------------------------------------------------------
  login.email.value = "good@test.com"; // clear email error
  console.assert(login.email.error === null, "[form] email valid");
  // password not touched — no error yet, valid stays true
  console.assert(login.valid === true, "[form] valid true when no errors set");

  login.password.touched = true; // blur on empty password
  console.assert(login.password.error === "Min 8 characters", "[form] password error set");
  console.assert(login.valid === false, "[form] valid false when any field has error");
  console.log("[form] valid derived state OK");

  // -----------------------------------------------------------------------
  // 5. reset()
  // -----------------------------------------------------------------------
  login.reset();
  console.assert(login.email.value === "", "[form] reset restores email value");
  console.assert(login.email.error === null, "[form] reset clears email error");
  console.assert(login.email.touched === false, "[form] reset clears touched");
  console.assert(login.email.dirty === false, "[form] reset clears dirty");
  console.assert(login.valid === true, "[form] valid true after reset");
  console.log("[form] reset OK");

  // -----------------------------------------------------------------------
  // 6. submit() — validation gate
  // -----------------------------------------------------------------------
  let submitted = false;
  const contactForm = form({
    fields: {
      name: { value: "", validate: (v) => (v.length > 0 ? null : "Name required") },
    },
    onSubmit: async () => {
      submitted = true;
    },
  });

  // submit with empty name — should be blocked
  contactForm.submit();
  console.assert(submitted === false, "[form] submit blocked by invalid field");
  console.assert(contactForm.name.error === "Name required", "[form] submit sets field errors");
  console.log("[form] submit validation gate OK");

  // -----------------------------------------------------------------------
  // 7. bind() helper
  // -----------------------------------------------------------------------
  const simple = form({
    fields: {
      username: {
        value: "",
        validate: (v) => (v.length > 2 ? null : "Too short"),
        validateOn: "blur+change",
      },
    },
  });

  const props = bind(simple.username);
  console.assert(props.value === "", "[bind] value reflects current field value");
  console.assert(typeof props.onValueChange === "function", "[bind] onValueChange is function");
  console.assert(typeof props.onBlur === "function", "[bind] onBlur is function");

  props.onBlur(); // triggers blur-based validation with empty value
  console.assert(simple.username.touched === true, "[bind] onBlur sets touched");
  console.assert(simple.username.error === "Too short", "[bind] onBlur triggers validation");

  props.onValueChange("alice"); // simulates input change
  console.assert(simple.username.value === "alice", "[bind] onValueChange updates value");
  console.assert(simple.username.error === null, "[bind] onValueChange triggers re-validation");
  console.log("[form] bind() helper OK");

  console.log("[form] all form primitive demos passed ✓");

  _setSSR(true);
}
