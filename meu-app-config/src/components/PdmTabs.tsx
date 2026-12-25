import { useLocation, useNavigate } from "react-router-dom";
import { Menubar, MenubarMenu, MenubarTrigger } from "@/components/ui/menubar";

const TABS = [
  { path: "/pdm", label: "Outputs" },
  { path: "/inputs", label: "Inputs" },
  { path: "/can-inputs", label: "CAN Inputs" },
  { path: "/pdm-live", label: "Ao vivo" },
  { path: "/pdm-can", label: "CAN ao vivo" },
];

// Abas da PDM, iguais em todas as telas dela.
export function PdmTabs() {
  const navigate = useNavigate();
  const { pathname } = useLocation();

  return (
    <Menubar className="border-white/10 bg-zinc-900/50 w-fit">
      {TABS.map(({ path, label }) => (
        <MenubarMenu key={path}>
          <MenubarTrigger
            className={`whitespace-nowrap data-[state=open]:bg-zinc-800 ${pathname === path ? "text-red-500 font-semibold" : "text-zinc-400 hover:text-zinc-100"}`}
            onClick={() => navigate(path)}
          >
            {label}
          </MenubarTrigger>
        </MenubarMenu>
      ))}
    </Menubar>
  );
}
