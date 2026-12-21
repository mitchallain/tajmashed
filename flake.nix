{
  description = "Taj Ma-Shed — Interactive Three.js 3D Shed Showcase";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell {
          packages = with pkgs; [
            nodejs_24
            pnpm
          ];

          shellHook = ''
            echo "Taj Ma-Shed devShell ready (node $(node --version))"
            echo "Run 'npm install && npm run dev' to launch the Three.js scene."
          '';
        };
      });
    };
}
