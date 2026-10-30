import { Link } from 'react-router-dom';
import { LegalDocument, LegalList, LegalP, type LegalSection } from './LegalDocument';

const sections: LegalSection[] = [
  {
    id: 'agreement',
    title: 'Using Practice Exam',
    content: (
      <>
        <LegalP>
          By using Practice Exam you agree to these terms. If you do not agree, please do not use the
          app. These terms work together with the{' '}
          <Link to="/privacy" className="text-[#BE185D] underline underline-offset-2">
            Privacy Policy
          </Link>
          .
        </LegalP>
        <LegalP>
          Practice Exam is a study tool. It helps you build practice questions from your own
          materials and rehearse under exam conditions. It is not an official exam, not affiliated
          with any school, exam board or publisher, and does not predict your results.
        </LegalP>
      </>
    )
  },
  {
    id: 'ai-content',
    title: 'AI-generated questions and answers',
    content: (
      <>
        <LegalP>
          Questions, answer keys, worked solutions and explanations are produced by AI models and by
          the app&apos;s parametric engine. They can be wrong, incomplete or poorly worded, including
          the marked correct answer.
        </LegalP>
        <LegalList>
          <li>Check important answers against your textbook, lecture notes or instructor.</li>
          <li>
            Treat the step-by-step derivations as a study aid, not as an authority. If a question
            looks wrong, trust your course materials.
          </li>
          <li>
            We are not responsible for marks, grades or decisions that depend on generated content.
          </li>
        </LegalList>
      </>
    )
  },
  {
    id: 'your-materials',
    title: 'Your materials',
    content: (
      <>
        <LegalP>
          You keep ownership of what you upload and of the question banks you build from it. You are
          responsible for having the right to use that material, including textbooks, past papers,
          web pages and videos, and for following their licences and your school&apos;s rules.
        </LegalP>
        <LegalP>
          Do not upload material that is unlawful, that you have no permission to copy, or that
          contains other people&apos;s personal data. You can share exported banks with classmates,
          but only share content you are allowed to share.
        </LegalP>
        <LegalP>
          The example bank in the app is synthetic demonstration data written for testing the exam
          engine.
        </LegalP>
      </>
    )
  },
  {
    id: 'acceptable-use',
    title: 'Acceptable use',
    content: (
      <>
        <LegalP>When you use the app, you agree not to:</LegalP>
        <LegalList>
          <li>Use it to cheat in a real, proctored or graded assessment.</li>
          <li>Overload, probe or attempt to disrupt the proxy or work around its rate limit.</li>
          <li>Use the web and YouTube tools to access content you are not permitted to access.</li>
          <li>Use the service to break the law or the terms of the services it connects to.</li>
        </LegalList>
      </>
    )
  },
  {
    id: 'shared-key-and-costs',
    title: 'Shared key, your key and costs',
    content: (
      <>
        <LegalP>
          Without your own key, generation uses a shared OpenRouter key operated for this app. It is
          limited (currently 25 generation batches per hour per IP address) and may be changed, slowed
          or turned off at any time.
        </LegalP>
        <LegalP>
          If you add your own OpenRouter key, usage is billed to your OpenRouter account under its
          pricing. The cost estimate shown before compiling is an approximation based on published
          rates and expected output size, not a quote. You are responsible for charges on your key
          and for keeping it secret.
        </LegalP>
      </>
    )
  },
  {
    id: 'your-data',
    title: 'Your data lives in your browser',
    content: (
      <LegalP>
        Banks, exam history and settings are stored in your browser, and we cannot restore them if
        they are lost. Clearing site data, changing browsers or devices, or a browser update can
        remove them. Export banks regularly if you want to keep them. You are responsible for your
        own backups.
      </LegalP>
    )
  },
  {
    id: 'third-party',
    title: 'Third-party services',
    content: (
      <LegalP>
        The app relies on Cloudflare, OpenRouter, the AI model providers you choose, and public
        sources such as YouTube, GitHub, Stack Exchange and Wikipedia. We do not control them. Their
        availability, accuracy and terms are their own, and your use of them is subject to those
        terms.
      </LegalP>
    )
  },
  {
    id: 'availability',
    title: 'Availability and changes',
    content: (
      <LegalP>
        We may update, limit or discontinue any part of the app, including features, supported
        models and the shared key, without notice. We try to keep the app working but do not promise
        it will always be available or error free.
      </LegalP>
    )
  },
  {
    id: 'warranty',
    title: 'No warranty',
    content: (
      <LegalP>
        The app is provided &quot;as is&quot; and &quot;as available&quot;, without warranties of any
        kind, whether express or implied, including accuracy, fitness for a particular purpose and
        non-infringement.
      </LegalP>
    )
  },
  {
    id: 'liability',
    title: 'Limit of liability',
    content: (
      <LegalP>
        To the extent the law allows, the operator of Practice Exam is not liable for any indirect or
        consequential loss, lost data, lost marks or lost study time arising from your use of the
        app or from reliance on generated content. Nothing in these terms limits liability that
        cannot be limited by law.
      </LegalP>
    )
  },
  {
    id: 'changes',
    title: 'Changes to these terms',
    content: (
      <LegalP>
        We may revise these terms. The date at the top shows the latest version, and continuing to
        use the app after a change means you accept it.
      </LegalP>
    )
  }
];

export function TermsView() {
  return (
    <LegalDocument
      title="Terms & Conditions"
      intro="The ground rules for using Practice Exam, in plain language."
      sections={sections}
    />
  );
}
