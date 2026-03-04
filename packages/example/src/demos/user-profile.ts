import { _setSSR, store, withTracking } from "@fast/core";

export function runUserProfileDemo(): void {
  _setSSR(false);

  const user = store({
    name: { first: "John", last: "Doe" },
    address: { city: "NYC", zip: "10001" },
  });

  // --- deep read ---
  console.assert(user.name.first === "John", "[user-profile] initial first name should be John");
  console.assert(user.address.city === "NYC", "[user-profile] initial city should be NYC");
  console.log("[user-profile] initial read OK");

  // --- per-property observer isolation ---
  let firstRuns = 0;
  let lastRuns = 0;
  let cityRuns = 0;

  withTracking(
    () => {
      firstRuns++;
    },
    () => {
      user.name.first;
    },
  );
  withTracking(
    () => {
      lastRuns++;
    },
    () => {
      user.name.last;
    },
  );
  withTracking(
    () => {
      cityRuns++;
    },
    () => {
      user.address.city;
    },
  );

  // Mutating name.first should fire only firstRuns
  user.name.first = "Jane";
  console.assert(firstRuns === 1, "[user-profile] first effect should have fired");
  console.assert(lastRuns === 0, "[user-profile] last effect must NOT fire on first change");
  console.assert(cityRuns === 0, "[user-profile] city effect must NOT fire on first change");
  console.log("[user-profile] name.first isolation OK");

  // Mutating address.city should fire only cityRuns
  user.address.city = "LA";
  console.assert(cityRuns === 1, "[user-profile] city effect should have fired");
  console.assert(firstRuns === 1, "[user-profile] first effect must NOT fire on city change");
  console.assert(lastRuns === 0, "[user-profile] last effect must NOT fire on city change");
  console.log("[user-profile] address.city isolation OK");

  // Replacing the entire address object notifies address-level observers
  let addressRuns = 0;
  withTracking(
    () => {
      addressRuns++;
    },
    () => {
      user.address;
    },
  );
  user.address = { city: "SF", zip: "94105" };
  console.assert(addressRuns === 1, "[user-profile] top-level address replacement should notify");
  console.log("[user-profile] object replacement OK");

  // Proxy cache — same reference on repeated access
  const ref1 = user.name;
  const ref2 = user.name;
  console.assert(
    ref1 === ref2,
    "[user-profile] repeated access should return same Proxy reference",
  );
  console.log("[user-profile] proxy cache OK");
}
