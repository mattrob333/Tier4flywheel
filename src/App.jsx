import Navbar from './components/Navbar';
import Hero from './components/Hero';
import Identity from './components/Identity';
import AIReadinessAudit from './components/AIReadinessAudit';
import Flywheel from './components/Flywheel';
import StageCards from './components/StageCards';
import Philosophy from './components/Philosophy';
import SocialProof from './components/SocialProof';
import BeyondHomeServices from './components/BeyondHomeServices';
import FAQSection from './components/FAQSection';
import HomeFAQ from './components/HomeFAQ';
import CTASection from './components/CTASection';
import Footer from './components/Footer';

function App() {
  return (
    <div className="relative w-full min-h-screen">
      <Navbar />
      <Hero />
      <Identity />
      <SocialProof />
      <StageCards />
      <Philosophy />
      <BeyondHomeServices />
      <Flywheel />
      <FAQSection />
      <HomeFAQ />
      <AIReadinessAudit />
      <CTASection />
      <Footer />
    </div>
  );
}

export default App;
