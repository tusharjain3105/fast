// PRD-124: a shared store whose members a page takes into consts.
import { store } from "@fast/core";

export const authStore = store({ preset: { link: "/login", label: "Log in" } });
