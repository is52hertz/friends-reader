// A fresh profile is a first install, which opens the guide in a tab in front: closed, for the
// scripts here that work on the tab in front. Gives whether it had opened.
export async function noGuide(context) {
  const its = (page) => page.url().endsWith('/welcome.html');
  for (let i = 0; i < 50; i++) {
    const guide = context.pages().find(its);
    if (guide) {
      await guide.close();
      return true;
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  return false;
}
