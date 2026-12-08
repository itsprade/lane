# Homebrew cask template. Copy into your tap (e.g. <owner>/homebrew-tap/Casks/lane.rb)
# and update version + sha256 for each release:
#   shasum -a 256 Lane_<version>_universal.dmg
cask "lane" do
  version "0.1.0"
  sha256 "REPLACE_WITH_UNIVERSAL_SHA256"

  url "https://github.com/itsprade/lane/releases/download/v#{version}/Lane_#{version}_universal.dmg"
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
