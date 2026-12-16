import { t } from '@zaidentia/shared/i18n';
import { XIcon } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import type * as React from 'react';
import { cn } from '@/lib/utils';

/** Side drawer (shadcn "sheet") on top of the Radix dialog. Slides with transform only. */
function Sheet(props: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="sheet" {...props} />;
}

function SheetContent({
  className,
  children,
  title,
  side = 'left',
  closeLabel = t`메뉴 닫기`,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  title: string;
  side?: 'left' | 'right';
  closeLabel?: string;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/40" />
      <DialogPrimitive.Content
        data-slot="sheet-content"
        aria-describedby={undefined}
        className={cn(
          'data-[state=open]:animate-in data-[state=closed]:animate-out fixed inset-y-0 z-50 flex h-full flex-col shadow-xl',
          side === 'left'
            ? 'bg-sidebar text-sidebar-foreground data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left left-0 w-72 max-w-[85vw] border-r duration-300'
            : 'bg-background text-foreground data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right right-0 w-[min(600px,100vw)] border-l data-[state=closed]:duration-200 data-[state=open]:duration-300',
          className,
        )}
        {...props}
      >
        <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
        {children}
        <DialogPrimitive.Close className="hover:bg-sidebar-accent focus-visible:ring-sidebar-ring absolute top-3.5 right-3 grid size-7 place-items-center rounded-md opacity-80 outline-hidden transition hover:opacity-100 focus-visible:ring-2">
          <XIcon className="size-4" />
          <span className="sr-only">{closeLabel}</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export { Sheet, SheetContent };
