// What reelkit says about itself where it's listed: the Claude Desktop extension (pack-mcpb.mjs) and the MCP Registry
// (registry-json.mjs) both read this, so the two never drift apart.
export const REPO = 'nathanaelhub/reelkit';
export const SERVER_NAME = `io.github.${REPO}`; // the registry's namespace for a GitHub owner
export const DESCRIPTION = 'Make short vertical videos (reels, TikToks, Shorts) from a sentence, on your computer.'; // the registry allows 100 characters
export const ICON_URL = `https://raw.githubusercontent.com/${REPO}/main/packaging/mcpb/icon.png`;
