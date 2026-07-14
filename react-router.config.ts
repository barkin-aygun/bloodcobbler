import type { Config } from "@react-router/dev/config";

export default {
  // Server-side render everything: shareable league pages plus a SPA feel for
  // the phone-at-the-table UI. Loaders/actions run in the Cloudflare Worker.
  ssr: true,
  future: {
    unstable_viteEnvironmentApi: true,
  },
} satisfies Config;
