import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { useState, type FormEvent } from "react";

import {
  api,
  getErrorMessage,
  queryKeys,
  unwrapData,
  type AreaSummary,
} from "../lib/api";
import { AREA_COLOR_SWATCHES, AREA_ICON_OPTIONS } from "../lib/dueness";
import { useToast } from "../lib/toast";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { Dialog, DialogContent } from "../ui/Dialog";
import { Field, Input } from "../ui/Input";
import { AreaIcon } from "./AreaIcon";

/** A small tinted area glyph used in nav, chips and headers. */
export function AreaGlyph({
  area,
  className,
}: {
  area: Pick<AreaSummary, "icon" | "color">;
  className?: string;
}) {
  return (
    <AreaIcon
      name={area.icon}
      className={cn("h-3.5 w-3.5 shrink-0", className)}
      style={{ color: area.color }}
    />
  );
}

/**
 * Create or edit an area: name, colour and icon. With `area` it edits;
 * without, it creates and navigates to the new area.
 */
export function AreaDialog({
  open,
  onOpenChange,
  area,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  area?: AreaSummary;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <AreaForm
          key={area?.id ?? "new"}
          area={area}
          onDone={() => onOpenChange(false)}
        />
      )}
    </Dialog>
  );
}

function AreaForm({
  area,
  onDone,
}: {
  area?: AreaSummary;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const [name, setName] = useState(area?.name ?? "");
  const [icon, setIcon] = useState(area?.icon ?? "home");
  const [color, setColor] = useState(
    area?.color ?? AREA_COLOR_SWATCHES[0]?.hex ?? "#2d5a47",
  );

  const save = useMutation({
    mutationFn: async () => {
      const body = { name: name.trim(), icon, color };
      if (area) {
        return unwrapData(
          await api.PATCH("/areas/{id}", {
            params: { path: { id: area.id } },
            body,
          }),
        );
      }
      return unwrapData(await api.POST("/areas", { body }));
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.areas });
      onDone();
      if (!area) {
        pushToast({ title: `Added area ${saved.name}` }, 3000);
        void navigate({
          to: "/areas/$areaId",
          params: { areaId: saved.id },
        });
      }
    },
    onError: (err) => {
      pushToast({
        title: area ? "Could not save area" : "Could not add area",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (name.trim()) save.mutate();
  };

  return (
    <DialogContent
      size="sm"
      title={area ? "Edit area" : "New area"}
      footer={
        <>
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="area-form"
            disabled={save.isPending || !name.trim()}
          >
            {area ? "Save" : "Add area"}
          </Button>
        </>
      }
    >
      <form id="area-form" onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Name" htmlFor="area-name">
          <Input
            id="area-name"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Kitchen, Yard, Admin…"
          />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-ink-muted">Colour</span>
          <div className="flex flex-wrap gap-1.5">
            {AREA_COLOR_SWATCHES.map((swatch) => (
              <button
                key={swatch.hex}
                type="button"
                title={swatch.name}
                aria-label={swatch.name}
                aria-pressed={color === swatch.hex}
                onClick={() => setColor(swatch.hex)}
                className={cn(
                  "flex h-6 w-6 items-center justify-center rounded-full",
                  color === swatch.hex &&
                    "ring-2 ring-ink ring-offset-2 ring-offset-surface",
                )}
                style={{ backgroundColor: swatch.hex }}
              >
                {color === swatch.hex && (
                  <Check className="h-3 w-3 text-white" />
                )}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-ink-muted">Icon</span>
          <div className="grid grid-cols-6 gap-1">
            {AREA_ICON_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                title={opt.label}
                aria-label={opt.label}
                aria-pressed={icon === opt.value}
                onClick={() => setIcon(opt.value)}
                className={cn(
                  "flex h-8 items-center justify-center rounded-md border transition-colors",
                  icon === opt.value
                    ? "border-accent bg-accent-soft"
                    : "border-border hover:bg-subtle",
                )}
              >
                <AreaIcon
                  name={opt.value}
                  className="h-4 w-4"
                  style={{ color: icon === opt.value ? color : undefined }}
                />
              </button>
            ))}
          </div>
        </div>
      </form>
    </DialogContent>
  );
}
