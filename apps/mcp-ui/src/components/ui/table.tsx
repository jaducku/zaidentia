import type * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * The container keeps the views' `table-wrap` class: the phone layout (ADR-0029, shared/responsive.ts)
 * turns `.table-wrap > table` rows into cards.
 */
function Table({
  className,
  frameClassName,
  ...props
}: React.ComponentProps<'table'> & { frameClassName?: string }) {
  return (
    <div
      data-slot="table-container"
      className={cn(
        'table-wrap bg-card relative w-full overflow-x-auto rounded-lg border shadow-xs',
        frameClassName,
      )}
    >
      <table
        data-slot="table"
        className={cn(
          'w-full caption-bottom text-[13px] [&_[data-variant=link]]:text-[length:inherit]',
          className,
        )}
        {...props}
      />
    </div>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<'thead'>) {
  return <thead data-slot="table-header" className={cn('[&_tr]:border-b', className)} {...props} />;
}

function TableBody({ className, ...props }: React.ComponentProps<'tbody'>) {
  return <tbody data-slot="table-body" className={cn('[&_tr:last-child]:border-0', className)} {...props} />;
}

function TableRow({ className, ...props }: React.ComponentProps<'tr'>) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        'hover:bg-muted/50 data-[state=selected]:bg-muted border-b transition-colors [&.clickable]:cursor-pointer',
        className,
      )}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<'th'>) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        'text-muted-foreground h-10 px-3 text-left align-middle text-xs font-medium wrap-break-word [&.num]:text-right [&:has([role=checkbox])]:pr-0',
        className,
      )}
      {...props}
    />
  );
}

function TableCell({ className, ...props }: React.ComponentProps<'td'>) {
  return (
    <td
      data-slot="table-cell"
      className={cn('px-3 py-2.5 align-middle wrap-break-word [&:has([role=checkbox])]:pr-0', className)}
      {...props}
    />
  );
}

function TableEmpty({ colSpan, children }: { colSpan: number; children: React.ReactNode }) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={colSpan} className="text-muted-foreground h-24 text-center">
        {children}
      </TableCell>
    </TableRow>
  );
}

export { Table, TableBody, TableCell, TableEmpty, TableHead, TableHeader, TableRow };
