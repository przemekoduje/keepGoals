import React from "react";

interface KeepGoalsLogoProps {
  className?: string;
  size?: "sm" | "md" | "lg";
}

export const KeepGoalsMark: React.FC<{ className?: string }> = ({
  className = "w-7 h-7",
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 100 92"
    fill="currentColor"
    aria-hidden="true"
    className={className}
  >
    <path d="M25.4 0H87.3L63.5 30.9H100L52.1 91.5V63.3H17.5L39.5 32.4H0L25.4 0Z" />
  </svg>
);

/**
 * Logo KeepGoals: geometryczny sygnet + czytelny wordmark „KeepGoals”.
 */
export const KeepGoalsLogo: React.FC<KeepGoalsLogoProps> = ({
  className = "",
  size = "md",
}) => {
  const styles =
    size === "lg"
      ? {
          wrap: "gap-3",
          mark: "w-10 h-9",
          text: "text-[34px]",
        }
      : size === "sm"
        ? {
            wrap: "gap-2",
            mark: "w-6 h-5",
            text: "text-[20px]",
          }
        : {
            wrap: "gap-2.5",
            mark: "w-7 h-6",
            text: "text-[24px]",
          };

  return (
    <span
      aria-label="KeepGoals"
      className={`inline-flex items-center select-none shrink-0 text-[#0B0D11] dark:text-white ${styles.wrap} ${className}`}
    >
      <KeepGoalsMark className={`${styles.mark} shrink-0`} />
      <span
        className={`font-headline font-semibold tracking-[-0.02em] leading-none ${styles.text}`}
      >
        KeepGoals
      </span>
    </span>
  );
};
