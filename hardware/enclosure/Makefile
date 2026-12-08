# Render the printable parts (needs OpenSCAD 2021.01 or newer) into build/*.stl and the preview pictures.
PARTS = front back door cartridge dpad button pill slider
all: $(PARTS:%=build/%.stl)
build/%.stl: vly1-handheld.scad
	@mkdir -p build
	openscad -o $@ -D 'part="$*"' vly1-handheld.scad
previews:
	xvfb-run -a openscad -o preview-front.png --imgsize=1200,800 --camera=60,-70,-230,0,0,10 --projection=p --colorscheme=Tomorrow -D 'part="assembly"' vly1-handheld.scad
	xvfb-run -a openscad -o preview-back-inside.png --imgsize=1200,800 --camera=40,-30,230,0,0,0 --projection=p --colorscheme=Tomorrow -D 'part="back"' vly1-handheld.scad
clean:
	rm -rf build

# The stage 1 MAKER shell (big and roomy, holds the breadboard build). Parts print flat as modelled.
MAKER = front back door slider cap dpad deck_dpad deck_ab deck_ss
maker: $(MAKER:%=build/maker-%.stl)
build/maker-%.stl: vly1-maker-shell.scad
	@mkdir -p build
	openscad -o $@ -D 'part="$*"' vly1-maker-shell.scad
maker-previews:
	xvfb-run -a openscad -o preview-maker-front.png --imgsize=1500,1000 --camera=0,0,27,-125,0,155,520 --projection=p --colorscheme=Tomorrow -D 'part="front_open"' vly1-maker-shell.scad
	xvfb-run -a openscad -o preview-maker-layout.png --imgsize=1500,1100 --camera=0,0,30,0,180,0,320 --projection=p --colorscheme=Tomorrow -D 'part="back_layout"' vly1-maker-shell.scad
	xvfb-run -a openscad -o preview-maker-rear.png --imgsize=1500,1000 --camera=0,0,27,-35,-25,0,520 --projection=p --colorscheme=Tomorrow -D 'part="assembly"' vly1-maker-shell.scad

# The final shell (pcb/main + pcb/cartridge). Print each part as the comment on its module says.
FINAL = front rear door cap pill dpad slider cart plug
final: $(FINAL:%=build/final-%.stl)
build/final-%.stl: vly1-final.scad
	@mkdir -p build
	openscad -o $@ -D 'part="$*"' vly1-final.scad
final-previews:
	xvfb-run -a openscad -o preview-final-front.png --imgsize=1600,900 --camera=0,0,0,0,180,0,330 --projection=o --colorscheme=Tomorrow -D 'part="assembly_full"' vly1-final.scad
	xvfb-run -a openscad -o preview-final-rear.png --imgsize=1600,900 --camera=0,0,12,0,0,0,330 --projection=o --colorscheme=Tomorrow -D 'part="assembly_full"' vly1-final.scad
	xvfb-run -a openscad -o preview-final-section.png --imgsize=1600,700 --camera=0,4,13,-80,0,0,250 --projection=o --colorscheme=Tomorrow -D 'part="assembly"' vly1-final.scad
