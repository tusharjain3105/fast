# PRD-43: Fast Website — Interactive Examples

## Goal
Build interactive example pages that demonstrate each Fast primitive in isolation. Each example is a working demo with the source code shown alongside, allowing the user to test framework features.

## Examples
1. **Counter** (`/examples/counter`) — state() + compute(): increment/decrement, derived doubled value, render count proof
2. **Todo List** (`/examples/todo`) — store() + For + Show: add/remove/toggle todos, filtered views, item count
3. **Form Validation** (`/examples/form`) — form(): multi-field form with validation rules, dirty/touched tracking, submit handling
4. **Live Search** (`/examples/search`) — query() + debounced input: async search with loading/error/success states
5. **Control Flow** (`/examples/control-flow`) — Show, For, Switch/Match: toggle visibility, dynamic lists, multi-branch rendering

## Layout per Example
- Left panel: interactive demo
- Right panel: source code with syntax highlighting
- Header: example title + description
- Navigation between examples
