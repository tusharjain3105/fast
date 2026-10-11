import type { State } from "@fast/core";
import { batch, For, mountApp, state } from "@fast/core/client";

interface Row {
  id: number;
  label: State<string>;
}

const adjectives = ["pretty", "large", "big", "small", "tall", "short", "long", "handsome", "plain", "quaint", "clean", "elegant", "easy", "angry", "crazy", "helpful", "mushy", "odd", "unsightly", "adorable", "important", "inexpensive", "cheap", "expensive", "fancy"]; // prettier-ignore
const colors = ["red", "yellow", "blue", "green", "pink", "brown", "purple", "brown", "white", "black", "orange"]; // prettier-ignore
const nouns = ["table", "chair", "house", "bbq", "desk", "car", "pony", "cookie", "sandwich", "burger", "pizza", "mouse", "keyboard"]; // prettier-ignore

function random(max: number): number {
  return Math.round(Math.random() * 1000) % max;
}

let nextId = 1;

function buildData(count: number): Row[] {
  const data = new Array<Row>(count);
  for (let i = 0; i < count; i++) {
    const label = `${adjectives[random(adjectives.length)]} ${colors[random(colors.length)]} ${nouns[random(nouns.length)]}`;
    data[i] = { id: nextId++, label: state(label) };
  }
  return data;
}

function Button({ id, text, onClick }: { id: string; text: string; onClick: () => void }): Node {
  return (
    <div class="col-sm-6 smallpad">
      <button id={id} class="btn btn-primary btn-block" type="button" onClick={onClick}>
        {text}
      </button>
    </div>
  );
}

function App(): Node {
  const rows = state<Row[]>([]);
  const selected = state<number | null>(null);

  const run = (): void => {
    rows.value = buildData(1000);
  };
  const runLots = (): void => {
    rows.value = buildData(10000);
  };
  const add = (): void => {
    rows.value = [...rows.value, ...buildData(1000)];
  };
  const update = (): void => {
    batch(() => {
      const list = rows.value;
      for (let i = 0; i < list.length; i += 10) list[i].label.value += " !!!";
    });
  };
  const clear = (): void => {
    rows.value = [];
  };
  const swapRows = (): void => {
    const list = rows.value.slice();
    if (list.length > 998) {
      const item = list[1];
      list[1] = list[998];
      list[998] = item;
      rows.value = list;
    }
  };
  const remove = (id: number): void => {
    rows.value = rows.value.filter((row) => row.id !== id);
  };

  return (
    <div class="container">
      <div class="jumbotron">
        <div class="row">
          <div class="col-md-6">
            <h1>Fast-keyed</h1>
          </div>
          <div class="col-md-6">
            <div class="row">
              <Button id="run" text="Create 1,000 rows" onClick={run} />
              <Button id="runlots" text="Create 10,000 rows" onClick={runLots} />
              <Button id="add" text="Append 1,000 rows" onClick={add} />
              <Button id="update" text="Update every 10th row" onClick={update} />
              <Button id="clear" text="Clear" onClick={clear} />
              <Button id="swaprows" text="Swap Rows" onClick={swapRows} />
            </div>
          </div>
        </div>
      </div>
      <table class="table table-hover table-striped test-data">
        <tbody>
          <For each={rows.value}>
            {(row: Row) => (
              <tr key={row.id} class={selected.value === row.id ? "danger" : ""}>
                <td class="col-md-1">{row.id}</td>
                <td class="col-md-4">
                  <a onClick={() => (selected.value = row.id)}>{row.label.value}</a>
                </td>
                <td class="col-md-1">
                  <a onClick={() => remove(row.id)}>
                    <span class="glyphicon glyphicon-remove" aria-hidden="true" />
                  </a>
                </td>
                <td class="col-md-6" />
              </tr>
            )}
          </For>
        </tbody>
      </table>
      <span class="preloadicon glyphicon glyphicon-remove" aria-hidden="true" />
    </div>
  );
}

mountApp(App, document.getElementById("main") ?? undefined);
