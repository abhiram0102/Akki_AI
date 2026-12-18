import { useEffect, useState, useRef } from "react";
export function useScrollAnimation(options = {}) {
  const { threshold = 0.1, rootMargin = "0px", triggerOnce = true } = options;
  const [isVisible, setIsVisible] = useState(false);
  const elementRef = useRef(null);
  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsVisible(true);
          if (triggerOnce) {
            observer.disconnect();
          }
        } else if (!triggerOnce) {
          setIsVisible(false);
        }
      },
      {
        threshold,
        rootMargin,
      },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [threshold, rootMargin, triggerOnce]);
  return [isVisible, elementRef];
}
// Hook for staggered animation effects
export function useStaggeredScrollAnimation(count, options = {}) {
  const { threshold = 0.1, rootMargin = "0px", triggerOnce = true } = options;
  const [isVisible, setIsVisible] = useState(false);
  const elementRefs = useRef([]);
  useEffect(() => {
    const elements = elementRefs.current.filter(Boolean);
    if (!elements.length) return;
    let observers = [];
    elements.forEach((element, index) => {
      if (!element) return;
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (entry.isIntersecting) {
            setTimeout(() => {
              setIsVisible(true);
            }, index * 100);
            if (triggerOnce) observer.disconnect();
          } else if (!triggerOnce) {
            setIsVisible(false);
          }
        },
        { threshold, rootMargin },
      );
      observer.observe(element);
      observers.push(observer);
    });
    return () => {
      observers.forEach((obs) => obs.disconnect());
    };
  }, [count, threshold, rootMargin]);
  return [isVisible, elementRefs];
}
