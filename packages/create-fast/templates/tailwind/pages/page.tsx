import { state } from "@fast/core";

import { Button } from "./_ui/button";
import { Card, CardBody, CardTitle } from "./_ui/card";
import { Input } from "./_ui/input";

export default function Page() {
  const count = state(0);
  const name = state("World");

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight">Hello, {name.value}!</h1>
        <p className="text-muted-foreground">
          A Fast app styled with Tailwind + a shadcn-inspired UI kit.
        </p>
      </div>

      <Card>
        <CardTitle>Fine-grained reactivity</CardTitle>
        <CardBody>
          <div className="flex items-center gap-3">
            <Button onClick={() => count.value++}>Count: {count.value}</Button>
            <Button variant="outline" onClick={() => count.value--}>
              Decrement
            </Button>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardTitle>Your name</CardTitle>
        <CardBody>
          <Input
            value={name.value}
            placeholder="Type your name…"
            onInput={(e: Event) => (name.value = (e.target as HTMLInputElement).value)}
          />
        </CardBody>
      </Card>
    </div>
  );
}
