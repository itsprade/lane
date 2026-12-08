# Homebrew cask template. Copy into your tap (e.g. <owner>/homebrew-tap/Casks/lane.rb)
# and update version + sha256 for each release:
#   shasum -a 256 Lane_<version>_aarch64.dmg Lane_<version>_x64.dmg
cask "lane" do
  arch arm: "aarch64", intel: "x64"

  version "0.1.0"
  sha256 arm:   "REPLACE_WITH_ARM64_SHA256",
         intel: "REPLACE_WITH_X64_SHA256"

  url "https://github.com/itsprade/lane/releases/download/v#{version}/Lane_#{version}_#{arch}.dmg"
  name "Lane"
  desc "Local-first task tracker driven by AI agents over MCP"
  homepage "https://github.com/itsprade/lane"

  depends_on macos: ">= :ventura"

  app "Lane.app"
  binary "#{appdir}/Lane.app/Contents/MacOS/lane-mcp"

  zap trash: [
    "~/Library/Application Support/Lane",
    "~/Library/Logs/Lane",
  ]
end
