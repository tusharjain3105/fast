import { state } from "@fast/core";
import { Zap } from "~icons/lucide";

import { Button } from "./_ui/button";
import { Card, CardBody, CardTitle } from "./_ui/card";
import { inputClass } from "./_ui/input";

// The component runs once; only the text nodes that read `count` and `name`
// update. `bind:value={name}` binds the input both ways: typing writes the signal.
// State created in here starts fresh on each visit; create it above the component to keep
// its value when you navigate away and back.
export const title = "Home";

export default function Page() {
  const count = state(0);
  const name = state("World");

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight">Hello, {name}!</h1>
        <p className="text-muted-foreground">
          A Fast app styled with Tailwind + a shadcn-inspired UI kit.
        </p>
      </div>

      <Card>
        <CardTitle>
          <span className="flex items-center gap-2">
            <Zap className="size-5 text-primary" />
            Fine-grained reactivity
          </span>
        </CardTitle>
        <CardBody>
          <div className="flex items-center gap-3">
            <Button onClick={() => count.value++}>Count: {count}</Button>
            <Button variant="outline" onClick={() => count.value--}>
              Decrement
            </Button>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardTitle>Your name</CardTitle>
        <CardBody>
          <input bind:value={name} placeholder="Type your name…" className={inputClass} />
        </CardBody>
      </Card>
    </div>
  );
}
