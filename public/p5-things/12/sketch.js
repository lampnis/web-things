let params;

function setup() {
  createCanvas(windowWidth, windowHeight);
  params = new SliderTree("Control panel");
}

function draw() {
  background(0);
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}
