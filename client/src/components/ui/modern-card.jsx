import * as React from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
const cardAnimations = {
  initial: {
    scale: 1,
    opacity: 1,
    filter: "brightness(1)",
  },
  hover: {
    scale: 1.02,
    opacity: 1,
    filter: "brightness(1.05)",
    transition: {
      type: "spring",
      stiffness: 300,
      damping: 20,
    },
  },
};
const ModernCard = React.forwardRef(
  ({ className, hoverEffect = true, children, ...props }, ref) => {
    return (
      <motion.div
        ref={ref}
        className={cn(
          "rounded-xl border bg-card text-card-foreground shadow transition-all",
          className,
        )}
        variants={cardAnimations}
        whileTap={{ scale: 0.98 }}
        whileHover={hoverEffect ? "hover" : undefined}
        {...props}
      >
        {children}
      </motion.div>
    );
  },
);
ModernCard.displayName = "ModernCard";
// Re-export the original card components for backward compatibility
export { ModernCard };
