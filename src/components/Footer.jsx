import React from 'react';

const Footer = () => {
    return (
        <footer className="bg-charcoal pt-24 pb-12 px-6 rounded-t-[4rem] text-ghost-white relative z-20">
            <div className="max-w-7xl mx-auto">

                <div className="grid grid-cols-1 md:grid-cols-4 gap-12 mb-20">
                    {/* Col 1 */}
                    <div className="md:col-span-1">
                        <div className="font-sans font-extrabold tracking-tight text-xl text-white mb-2">
                            TIER <span className="text-brand-green">4</span>
                        </div>
                        <div className="font-sans font-normal tracking-[0.1em] text-xs mb-4 text-ghost-white/50 uppercase">
                            Intelligence
                        </div>
                        <p className="font-sans text-sm text-ghost-white/50 max-w-[220px]">
                            Helping organizations understand where AI belongs, design practical solutions, and build systems that improve how people work.
                        </p>
                    </div>

                    {/* Col 2 */}
                    <div className="flex flex-col space-y-3">
                        <h4 className="font-sans font-bold text-white mb-2">Navigate</h4>
                        <a href="/" className="text-sm text-ghost-white/50 hover:text-white transition-colors link-lift">Home</a>
                        <a href="/services/" className="text-sm text-ghost-white/50 hover:text-white transition-colors link-lift">Services</a>
                        <a href="/about/" className="text-sm text-ghost-white/50 hover:text-white transition-colors link-lift">About</a>
                        <a href="/contact/" className="text-sm text-ghost-white/50 hover:text-white transition-colors link-lift">Contact</a>
                    </div>

                    {/* Col 3 */}
                    <div className="flex flex-col space-y-3">
                        <h4 className="font-sans font-bold text-white mb-2">Services</h4>
                        <a href="/services/ai-opportunity-audit/" className="text-sm text-ghost-white/50 hover:text-white transition-colors link-lift">AI Opportunity Audit</a>
                        <a href="/services/ai-strategy-blueprint/" className="text-sm text-ghost-white/50 hover:text-white transition-colors link-lift">AI Strategy &amp; Blueprint</a>
                        <a href="/services/custom-ai-solutions/" className="text-sm text-ghost-white/50 hover:text-white transition-colors link-lift">Custom AI Solutions</a>
                        <a href="/services/ai-enablement-training/" className="text-sm text-ghost-white/50 hover:text-white transition-colors link-lift">AI Enablement &amp; Training</a>
                        <a href="/services/fractional-ai-leadership/" className="text-sm text-ghost-white/50 hover:text-white transition-colors link-lift">Fractional AI Leadership</a>
                    </div>

                    {/* Col 4 */}
                    <div className="flex flex-col space-y-3">
                        <h4 className="font-sans font-bold text-white mb-2">Connect</h4>
                        <a href="mailto:info@tier4intelligence.com" className="text-sm text-ghost-white/50 hover:text-white transition-colors link-lift">
                            info@tier4intelligence.com
                        </a>
                        <a href="https://www.linkedin.com/company/tier-4-intelligence" target="_blank" rel="noopener noreferrer" className="text-sm text-ghost-white/50 hover:text-white transition-colors link-lift">
                            LinkedIn
                        </a>
                        <a href="https://dutygraph.com/" className="text-sm text-ghost-white/50 hover:text-white transition-colors link-lift">
                            DutyGraph: map who does what in your company
                        </a>
                    </div>
                </div>

                {/* Bottom Bar */}
                <div className="pt-8 border-t border-white/10 flex flex-col md:flex-row justify-between items-center gap-4">
                    <div className="flex items-center space-x-3 bg-[#0B1426] px-4 py-2 rounded-full border border-white/5">
                        <span className="w-2 h-2 rounded-full bg-green-400 animate-pulse"></span>
                        <span className="font-mono text-xs text-green-400 uppercase tracking-widest">Build a More Intelligent Business</span>
                    </div>
                    <div className="flex flex-col md:flex-row items-center gap-3 font-sans text-xs text-ghost-white/30">
                        <span>&copy; {new Date().getFullYear()} Tier 4 Intelligence. Alpharetta, GA.</span>
                        <a href="/admin" className="hover:text-ghost-white/70 transition-colors">Advisor Login</a>
                    </div>
                </div>

            </div>
        </footer>
    );
};

export default Footer;
