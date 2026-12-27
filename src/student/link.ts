/** 学生の端末かどうかを決める。台帳を使う端末（パスワードがある）で QR を開いたときは、その画面だけ学生用になる。 */
import { forgetLab, labLink } from "../core/google/oauth";
import { plain, type StudentLink } from "../core/store";

export async function findStudent(ordinary: boolean): Promise<StudentLink | null> {
  const [saved, lock] = await Promise.all([plain.get("student"), plain.get("lock")]).catch(() => [undefined, undefined]);
  const lab = labLink();
  if (lab) {
    const next = { ...lab, name: saved?.name ?? "" };
    await saveStudent(next);
    return next;
  }
  return ordinary && !lock ? (saved ?? null) : null;
}
/** 保存できない端末でも、開いている間は使える */
export const saveStudent = (link: StudentLink): Promise<void> => plain.put("student", link).catch(() => {});
export async function dropStudent(): Promise<void> {
  forgetLab();
  await plain.delete("student").catch(() => {});
  location.reload();
}
