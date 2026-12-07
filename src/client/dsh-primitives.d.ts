declare module '@deepseek-ai/dsh-client-ui-primitives' {
  import type {
    ButtonHTMLAttributes,
    ForwardRefExoticComponent,
    InputHTMLAttributes,
    JSX,
    KeyboardEventHandler,
    ReactNode,
    RefAttributes,
    RefObject,
  } from 'react';

  export interface IconProps {
    size?: number;
    className?: string;
    'aria-hidden'?: boolean | 'true' | 'false';
  }

  export type IconComponent = (props: IconProps) => JSX.Element;

  export const IconShareOutlineRegular: IconComponent;
  export const IconShareOutlineMedium: IconComponent;
  export const IconDownloadOutlineRegular: IconComponent;
  export const IconDownloadOutlineMedium: IconComponent;
  export const IconUploadOutlineRegular: IconComponent;
  export const IconUploadOutlineMedium: IconComponent;
  export const IconFolderCloseRegular: IconComponent;
  export const IconFolderOpenOutlineRegular: IconComponent;
  export const IconChevronDownOutlineRegular: IconComponent;
  export const IconEditOutlineRegular: IconComponent;
  export const IconCheckCircleOutlineRegular: IconComponent;
  export const IconCheckOutlineRegular: IconComponent;
  export const IconWarningOutlineRegular: IconComponent;
  export const IconPaperclipOutlineRegular: IconComponent;
  export const IconChecklistOutlineRegular: IconComponent;
  export const IconCloseOutlineRegular: IconComponent;

  export type ButtonVariant = 'primary' | 'ghost' | 'outline' | 'toolbar' | 'danger';

  export const Button: ForwardRefExoticComponent<
    {
      variant?: ButtonVariant;
      size?: 'md' | 'sm';
      icon?: ReactNode;
      className?: string | undefined;
      children?: ReactNode;
    } & ButtonHTMLAttributes<HTMLButtonElement> &
      RefAttributes<HTMLButtonElement>
  >;

  export const Input: ForwardRefExoticComponent<
    {
      icon?: ReactNode;
      className?: string;
    } & InputHTMLAttributes<HTMLInputElement> &
      RefAttributes<HTMLInputElement>
  >;

  export function Checkbox(props: {
    checked: boolean;
    onChange: (next: boolean) => void;
    label?: ReactNode;
    disabled?: boolean;
    title?: string | undefined;
    className?: string | undefined;
    modalAutofocus?: boolean;
  }): JSX.Element;

  export function Switch(props: {
    checked: boolean;
    onChange: (next: boolean) => void;
    label: string;
    disabled?: boolean;
    title?: string | undefined;
    className?: string | undefined;
  }): JSX.Element;

  export interface MenuEntry {
    readonly id: string;
    readonly label: ReactNode;
    readonly icon?: ReactNode;
    readonly disabled?: boolean;
    readonly danger?: boolean;
  }

  export function Menu(props: {
    open: boolean;
    anchor: ReactNode;
    items?: readonly MenuEntry[];
    children?: ReactNode;
    selectedId?: string;
    onSelect?: (id: string) => void;
    onClose: () => void;
    align?: 'start' | 'end';
    side?: 'bottom' | 'top' | 'right';
    portal?: boolean;
    dense?: boolean;
    compact?: boolean;
    autoFocus?: boolean;
    selection?: 'check' | 'fill';
    anchorRef?: RefObject<HTMLElement | null>;
    minWidthFromAnchor?: boolean;
    footer?: readonly MenuEntry[];
    className?: string;
    listClassName?: string;
  }): JSX.Element;

  export function Modal(props: {
    open: boolean;
    onClose: () => void;
    title: ReactNode;
    closeLabel: string;
    description?: ReactNode;
    children?: ReactNode;
    footer?: ReactNode;
    className?: string;
    contentClassName?: string;
    onKeyDownCapture?: KeyboardEventHandler<HTMLDivElement>;
    tone?: 'default' | 'warning' | 'danger';
  }): JSX.Element;

  export function Pill(
    props: {
      active?: boolean;
      className?: string | undefined;
      children?: ReactNode;
    } & ButtonHTMLAttributes<HTMLButtonElement>,
  ): JSX.Element;

  export interface SegmentedControlOption<Value extends string = string> {
    value: Value;
    label: string;
    disabled?: boolean;
    title?: string;
  }

  export function SegmentedControl<Value extends string>(props: {
    id?: string;
    value: Value;
    options: readonly SegmentedControlOption<Value>[];
    onChange: (next: Value) => void;
    label: string;
    disabled?: boolean;
    className?: string | undefined;
  }): JSX.Element;

  export type TagTone =
    | 'outline'
    | 'solid'
    | 'neutral'
    | 'quiet'
    | 'success'
    | 'info'
    | 'warning'
    | 'danger';

  export function Tag(props: {
    tone?: TagTone;
    className?: string | undefined;
    children?: ReactNode;
  }): JSX.Element;

  export function Tooltip(props: {
    label: string;
    side?: 'top' | 'bottom' | 'left' | 'right';
    delayMs?: number;
    focusDelayMs?: number;
    portal?: boolean;
    disabled?: boolean;
    children: ReactNode;
  }): JSX.Element;

  export function Toast(props: {
    text: string;
    tone?: 'default' | 'success' | 'error' | 'warning';
    icon?: ReactNode;
    holdMs?: number;
    onDone?: () => void;
  }): JSX.Element;

  export function fileSizeText(bytes: number): string;
}
