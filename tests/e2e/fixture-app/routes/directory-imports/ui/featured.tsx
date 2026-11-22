import { Badge, Counter } from ".";

// Imports its own folder's index as ".", which TypeScript and Bun accept.
export const Featured = () => (
  <div>
    <Badge label="featured" />
    <Counter id="dir-dot" />
  </div>
);
