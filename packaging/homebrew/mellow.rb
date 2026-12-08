# Homebrew cask template. Copy into your tap (e.g. <owner>/homebrew-tap/Casks/lane.rb)
# and update version + sha256 for each release:
#   shasum -a 256 Mellow_<version>_universal.dmg
cask "mellow" do
  version "0.1.0"
  sha256 "REPLACE_WITH_UNIVERSAL_SHA256"

  url "https://github.com/itsprade/mellow/releases/download/v#{version}/Mellow_#{version}_universal.dmg"
  name "Mellow"
  desc "Local-first task tracker driven by AI agents over MCP"
  homepage "https://github.com/itsprade/mellow"

  depends_on macos: ">= :ventura"

  app "Mellow.app"
  binary "#{appdir}/Mellow.app/Contents/MacOS/mellow-mcp"

  zap trash: [
    "~/Library/Application Support/Mellow",
    "~/Library/Logs/Mellow",
  ]
end
