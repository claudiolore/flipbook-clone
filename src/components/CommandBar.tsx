import { useId, useRef, type ReactNode } from "react";
import { ClipIcon } from "./icons";
import styles from "./CommandBar.module.css";

interface Props {
  value: string;
  placeholder: string;
  disabled: boolean;
  canSubmit: boolean;
  chip: ReactNode;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onPhotoPicked: (file: File) => void;
}

export function CommandBar({
  value,
  placeholder,
  disabled,
  canSubmit,
  chip,
  onChange,
  onSubmit,
  onPhotoPicked,
}: Props) {
  const inputId = useId();
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <form
      className={styles.bar}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) onSubmit();
      }}
    >
      {chip}
      <div className={styles.row}>
        <input
          ref={fileRef}
          id={inputId}
          className={styles.fileInput}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          disabled={disabled}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) onPhotoPicked(file);
            event.target.value = "";
          }}
        />
        <label className={styles.attach} htmlFor={inputId} title="Upload a photo">
          <ClipIcon />
          <span className={styles.attachLabel}>Photo</span>
        </label>
        <input
          className={styles.input}
          type="text"
          maxLength={300}
          autoComplete="off"
          placeholder={placeholder}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
        <button className={styles.submit} type="submit" disabled={!canSubmit}>
          Generate
        </button>
      </div>
    </form>
  );
}
