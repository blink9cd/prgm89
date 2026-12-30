# Homebrew Cask definition for Prgm89.app.
# The release workflow populates the tagged archive URL and sha256 on publish.
cask "prgm89" do
  version "0.1.0"
  sha256 :no_check # Replaced with the release archive SHA-256 on publish.

  url "https://github.com/<owner>/prgm89/releases/download/v#{version}/Prgm89-#{version}-macos.zip"
  name "Prgm89"
  desc "Native macOS Dock wrapper for the Prgm89 TI-89 (68k) TI-BASIC player"
  homepage "https://github.com/<owner>/prgm89"

  depends_on macos: ">= :sonoma"

  app "Prgm89.app"

  zap trash: [
    "~/Library/Application Support/Prgm89",
  ]
end
