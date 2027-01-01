import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.wakeforged.speakeasy",
  appName: "SpeakEasy",
  webDir: "dist",
  android: {
    allowMixedContent: false,
  },
};

export default config;