/**
 * অ্যাপের পোস্ট বাইরে পাঠানোর আগে অন্যদের ই-মেইল সরানো। ডাটাবেজের তথ্য বদলায় না।
 * অ্যাপ লাইকের সংখ্যা নেয় তালিকার দৈর্ঘ্য থেকে এবং নিজের লাইক চেনে নিজের ই-মেইল দিয়ে,
 * তাই তালিকা একই দৈর্ঘ্যের থাকে আর দর্শকের নিজের ই-মেইল থেকে যায়।
 */
const publicPost = (doc, viewerEmail) => {
  if (!doc) return doc;
  const mine = (email) => Boolean(viewerEmail) && email === viewerEmail;
  const withoutEmail = ({ email, ...rest }) => (mine(email) ? { ...rest, email } : rest);
  const post = withoutEmail(doc);
  if (Array.isArray(doc.likes)) post.likes = doc.likes.map((email, i) => (mine(email) ? email : `member-${i + 1}`));
  if (Array.isArray(doc.comments)) post.comments = doc.comments.map((c) => (c && typeof c === "object" ? withoutEmail(c) : c));
  return post;
};

module.exports = publicPost;
