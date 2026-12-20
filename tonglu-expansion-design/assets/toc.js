(function () {
  var links = Array.prototype.slice.call(document.querySelectorAll('.toc a'));
  if (!links.length) return;

  var sections = links
    .map(function (link) {
      var id = link.getAttribute('href').replace('#', '');
      return { link: link, section: document.getElementById(id) };
    })
    .filter(function (entry) { return entry.section; });

  function setActive(activeLink) {
    links.forEach(function (link) { link.classList.toggle('active', link === activeLink); });
  }

  if ('IntersectionObserver' in window) {
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var match = sections.filter(function (item) { return item.section === entry.target; })[0];
        if (match) setActive(match.link);
      });
    }, { rootMargin: '-20% 0px -70% 0px', threshold: 0 });

    sections.forEach(function (item) { observer.observe(item.section); });
  }

  setActive(links[0]);
})();
