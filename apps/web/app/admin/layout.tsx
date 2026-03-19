import type { ReactNode } from "react";
import { AdminShell } from "./shell";

export default function AdminLayout(props: { children: ReactNode }) {
  return <AdminShell>{props.children}</AdminShell>;
}

