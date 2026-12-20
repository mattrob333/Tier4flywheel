import { HOME_FAQS } from '../data/homeFaqs'

const HomeFAQ = () => {
  return (
    <section id="faq" className="py-32 px-6 bg-slate-dark text-ghost-white">
      <div className="max-w-5xl mx-auto">
        <div className="text-center mb-16">
          <span className="block font-mono text-xs md:text-sm tracking-widest text-champagne mb-4 uppercase">
            Common questions
          </span>
          <h2 className="font-sans font-extrabold text-4xl md:text-5xl lg:text-6xl text-white tracking-tight mb-6">
            Direct answers about the work.
          </h2>
          <p className="font-sans text-lg md:text-xl text-ghost-white/70 max-w-3xl mx-auto leading-relaxed">
            Short, plain answers to the questions leaders usually ask before an AI Opportunity Audit.
          </p>
        </div>
        <div className="space-y-4">
          {HOME_FAQS.map((item) => (
            <details key={item.question} className="rounded-2xl border border-white/5 bg-navy-deep/80 p-6">
              <summary className="cursor-pointer list-none font-sans text-lg md:text-xl font-semibold text-white">
                {item.question}
              </summary>
              <p className="mt-4 font-sans text-base md:text-lg text-ghost-white/70 leading-relaxed">
                {item.answer}
              </p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}

export default HomeFAQ
