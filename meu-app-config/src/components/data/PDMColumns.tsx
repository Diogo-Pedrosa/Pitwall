// src/components/pages/pdm-columns.tsx
import { ColumnDef } from "@tanstack/react-table"
import { Checkbox } from "@/components/ui/checkbox"

// Input Type
export type PDMInput = {
  id: string
  name: string
  source: string
  pin: string
}

// Columns for Inputs
export const inputColumns: ColumnDef<PDMInput>[] = [
  {
    id: "select",
    header: () => null,
    cell: ({ row }) => (
      <Checkbox
        checked={row.getIsSelected()}
        onCheckedChange={(value) => row.toggleSelected(!!value)}
        aria-label="Select row"
      />
    ),
    enableSorting: false,
    enableHiding: false,
  },
  { accessorKey: "id", header: "ID" },
  { accessorKey: "name", header: "Nome" },
  { accessorKey: "source", header: "Source" },
  { accessorKey: "pin", header: "Pino" },
];
