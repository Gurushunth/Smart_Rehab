import { useEffect } from 'react';

interface ParticlesWindow extends Window {
  particlesJS?: (tagId: string, params: Record<string, unknown>) => void;
  pJSDom?: Array<{
    pJS?: {
      fn?: {
        vendors?: {
          destroypJS?: () => void;
        };
      };
    };
  }>;
}

export function ParticlesBackground() {
  useEffect(() => {
    const win = window as ParticlesWindow;
    if (!win.particlesJS) return;

    win.particlesJS('particles-bg', {
      particles: {
        number: {
          value: 55,
          density: { enable: true, value_area: 900 },
        },
        color: {
          value: ['#d4d4d8', '#a1a1aa', '#71717a', '#52525b'],
        },
        shape: {
          type: 'circle',
        },
        opacity: {
          value: 0.4,
          random: true,
          anim: { enable: true, speed: 0.8, opacity_min: 0.12, sync: false },
        },
        size: {
          value: 3,
          random: true,
          anim: { enable: false },
        },
        line_linked: {
          enable: true,
          distance: 145,
          color: '#52525b',
          opacity: 0.32,
          width: 1,
        },
        move: {
          enable: true,
          speed: 1.2,
          direction: 'none',
          random: true,
          straight: false,
          out_mode: 'out',
          bounce: false,
        },
      },
      interactivity: {
        detect_on: 'window',
        events: {
          onhover: { enable: true, mode: 'grab' },
          onclick: { enable: false },
          resize: true,
        },
        modes: {
          grab: {
            distance: 160,
            line_linked: { opacity: 0.55 },
          },
        },
      },
      retina_detect: true,
    });

    return () => {
      if (win.pJSDom && win.pJSDom.length > 0) {
        for (const instance of win.pJSDom) {
          instance.pJS?.fn?.vendors?.destroypJS?.();
        }
        win.pJSDom = [];
      }
    };
  }, []);

  return (
    <div
      id="particles-bg"
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0"
    />
  );
}
