(function () {
  var stage = document.querySelector(".tv-stage");
  if (!stage) return;
  var video = stage.querySelector("video");
  var steps = Array.prototype.slice.call(document.querySelectorAll(".tv-steps button"));

  video.controls = false;

  function play(at) {
    function go() { video.currentTime = at; video.play(); }
    if (video.readyState > 0) return go();
    video.addEventListener("loadedmetadata", go, { once: true });
    video.preload = "auto";
    video.load();
  }

  stage.querySelector(".tv-start").addEventListener("click", function () { video.play(); video.focus(); });
  video.addEventListener("play", function () { stage.classList.add("playing"); video.controls = true; });
  video.addEventListener("timeupdate", function () {
    var now = -1;
    steps.forEach(function (b, i) { if (video.currentTime + 0.1 >= Number(b.dataset.at)) now = i; });
    steps.forEach(function (b, i) {
      if (i === now) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
    });
  });
  steps.forEach(function (b) {
    b.addEventListener("click", function () {
      play(Number(b.dataset.at));
      stage.scrollIntoView({ block: "center" });
    });
  });
})();
