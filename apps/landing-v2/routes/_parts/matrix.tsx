import { NAME, repoLink } from "../../data/brand";
import { CHECKED, COMPETITORS, GROUPS } from "../../data/comparison";
import type { Cell, CellValue } from "../../data/types";

// The word carries the meaning; the mark only helps the eye scan a column.
const SHOWN: Record<CellValue, { mark: string; word: string }> = {
  yes: { mark: "●", word: "Yes" },
  partial: { mark: "◐", word: "Partly" },
  no: { mark: "○", word: "No" },
  "n/a": { mark: "", word: "n/a" },
  "via plugin": { mark: "◌", word: "Via plugin" },
  soon: { mark: "◔", word: "Soon" },
  text: { mark: "", word: "" },
  unverified: { mark: "?", word: "Unverified" },
};

function CellView(props: { cell: Cell; fast?: boolean }) {
  const { cell } = props;
  const shown = SHOWN[cell.value];
  const href = props.fast ? repoLink(cell.href) : cell.href;
  return (
    <td class={`cell cell-${cell.value.replace(/[^a-z]/g, "")}`}>
      <a href={href} rel={props.fast ? undefined : "noopener"}>
        <span class="cell-value">
          <span aria-hidden="true">{shown.mark}</span> {shown.word}
        </span>
        <span class="cell-note">{cell.note}</span>
      </a>
    </td>
  );
}

export function Matrix() {
  return (
    <div class="matrix-wrap" data-testid="matrix">
      <div class="matrix-scroll" tabindex="0" role="region" aria-label="Comparison table">
        <table class="matrix">
          <caption class="sr-only">
            {NAME} compared with Next.js, Elysia, TanStack Start, Vite and SolidStart, checked{" "}
            {CHECKED}
          </caption>
          <thead>
            <tr>
              <th scope="col" class="matrix-feature">
                Feature
              </th>
              <th scope="col" class="matrix-fast">
                {NAME}
                <span class="matrix-kind">Bun framework</span>
              </th>
              {COMPETITORS.map((competitor) => (
                <th scope="col">
                  <a href={competitor.home} rel="noopener">
                    {competitor.name}
                  </a>
                  <span class="matrix-kind">{competitor.kind}</span>
                </th>
              ))}
            </tr>
          </thead>
          {GROUPS.map((group) => (
            <tbody>
              <tr class="matrix-group">
                <th scope="colgroup" colspan={7}>
                  {group.title}
                </th>
              </tr>
              {group.rows.map((row) => (
                <tr id={`row-${row.id}`}>
                  <th scope="row" class="matrix-feature">
                    {row.label}
                  </th>
                  <CellView cell={row.fast} fast />
                  {COMPETITORS.map((competitor) => (
                    <CellView cell={row.others[competitor.id]} />
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <p class="matrix-legend">
        <span>● Yes</span> <span>◐ Partly</span> <span>○ No</span> <span>◌ Via plugin</span>{" "}
        <span>◔ Soon</span> <span>? Unverified: not confirmed in that project's docs</span>{" "}
        <span>n/a: outside what it is</span>
      </p>
    </div>
  );
}
