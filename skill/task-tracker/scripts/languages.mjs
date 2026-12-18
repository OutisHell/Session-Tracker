// Only trusted locale names may be included in the model instruction.
export const languages=Object.freeze({ko:'Korean',en:'English',ja:'Japanese','zh-CN':'Simplified Chinese',
  es:'Spanish','pt-BR':'Brazilian Portuguese',ru:'Russian',ar:'Modern Standard Arabic'})
export const languageCode=value=>typeof value==='string' && Object.hasOwn(languages,value) ? value : 'ko'
