// 应用自带的字体：只经这里引入。
// Poppins SemiBold（SIL OFL 1.1，许可见 assets/fonts/Poppins-OFL.txt）：简洁的几何无衬线英文字体，只用于学习阶段标签（New / Learning / Mastered）。
import poppins from "../../assets/fonts/Poppins-SemiBold.ttf";

/** 标签英文字体的字体族名（fontFamily） */
export const TAG_FONT: string = poppins;

/**
 * 阅读用的衬线字体（弹框的词头、词性、英文例句），用系统自带的，不打包：
 * Windows / macOS 都有 Georgia；中文字符由系统回退到雅黑 / 苹方。
 */
export const READING_SERIF = "Georgia";
