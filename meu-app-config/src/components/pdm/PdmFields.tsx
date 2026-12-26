import { useEffect, useState, type ReactNode } from "react";
import { signalPlace } from "@/lib/pdmConfig";
import type { BoardInput } from "../../../electron/pdm/config";

const FIELD = "bg-zinc-950 border border-zinc-800 rounded-md px-2 py-1.5 text-sm text-zinc-100 outline-none focus:border-red-600";

export function Field({ label, children }: { label: string; children: ReactNode }) {
    return <label className="flex flex-col gap-1 text-xs text-zinc-400">{label}{children}</label>;
}

export function TextField({ value, onChange, label, className = "" }: { value: string; onChange: (value: string) => void; label?: string; className?: string }) {
    return <input className={`${FIELD} ${className}`} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />;
}

const toNumber = (text: string) => {
    const value = text.trim().replace(",", ".");
    return value === "" ? NaN : Number(value); // aceita 0x624
};

// Só passa adiante um número inteiro de se ler. Ao sair do campo, volta para o último que valeu.
export function NumberField({ value, onChange, label, className = "w-20" }: { value: number; onChange: (value: number) => void; label?: string; className?: string }) {
    const [text, setText] = useState(String(value));

    useEffect(() => {
        setText((current) => (toNumber(current) === value ? current : String(value)));
    }, [value]);

    return (
        <input
            className={`${FIELD} font-mono-data text-right ${Number.isFinite(toNumber(text)) ? "" : "border-red-500"} ${className}`}
            aria-label={label}
            value={text}
            onChange={(e) => {
                setText(e.target.value);
                const next = toNumber(e.target.value);
                if (Number.isFinite(next)) onChange(next);
            }}
            onBlur={() => setText(String(value))}
        />
    );
}

export function SelectField<T extends string>({ value, onChange, options, label, className = "" }: {
    value: T; onChange: (value: T) => void; options: Record<T, string>; label?: string; className?: string;
}) {
    return (
        <select className={`${FIELD} ${className}`} aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
            {(Object.entries(options) as [T, string][]).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select>
    );
}

// Escolhe um dos CAN Inputs. "none" aparece quando ficar sem nenhum é permitido.
export function InputSelect({ value, onChange, inputs, none, label, className = "" }: {
    value: number | null; onChange: (value: number | null) => void; inputs: (BoardInput | null)[]; none?: string; label?: string; className?: string;
}) {
    return (
        <select
            className={`${FIELD} ${className}`} aria-label={label} value={value ?? ""}
            onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
        >
            {none !== undefined && <option value="">{none}</option>}
            {inputs.map((input, i) => input && <option key={i} value={i}>{input.name || `CAN Input ${i + 1}`} ({signalPlace(input)})</option>)}
        </select>
    );
}
