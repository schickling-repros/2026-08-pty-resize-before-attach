{
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    pty.url = "github:compoundingtech/pty/9eb958c5aae026d5c05690ab72b528662c55708d";
  };

  outputs = { nixpkgs, pty, ... }:
    let
      systems = [ "aarch64-darwin" "aarch64-linux" "x86_64-darwin" "x86_64-linux" ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
    in {
      devShells = forAllSystems (system: {
        default = nixpkgs.legacyPackages.${system}.mkShell {
          packages = [
            nixpkgs.legacyPackages.${system}.nodejs_24
            pty.packages.${system}.default
          ];
        };
      });
    };
}
