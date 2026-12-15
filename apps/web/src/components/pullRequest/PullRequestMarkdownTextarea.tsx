import { Textarea, type TextareaProps } from "../ui/textarea";

/** Markdown textarea for diff comments. */
export function PullRequestMarkdownTextarea({
  ref,
  value,
  onValueChange,
  ...props
}: Omit<TextareaProps, "value" | "onChange"> & {
  readonly value: string;
  readonly onValueChange: (value: string) => void;
}) {
  return (
    <Textarea
      {...props}
      ref={ref}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    />
  );
}
