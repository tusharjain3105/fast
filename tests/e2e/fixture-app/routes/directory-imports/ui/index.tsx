import { state } from "@fast/core";

export const Badge = (props: { label: string }) => (
  <span data-testid="dir-badge">{props.label}</span>
);

export const Counter = (props: { id: string }) => {
  const clicks = state(0);
  return (
    <button type="button" data-testid={props.id} onClick={() => clicks.value++}>
      {clicks}
    </button>
  );
};
